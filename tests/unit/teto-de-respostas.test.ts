/**
 * TETO DE RESPOSTAS AUTOMÁTICAS POR CONVERSA (#4590), parte pura (porte do Deskcomm).
 *
 * O defeito medido: dois robôs se responderam 216 vezes em uma hora num contato só, e
 * nenhum gate barrou. O que falta é uma trava de CONTAGEM por conversa numa janela.
 *
 * O que este arquivo prova, sem banco:
 *  1. knobs inválidos caem no padrão conservador (zero, negativo, fração);
 *  2. o gate tem três estados: ausente (no-op), leitura falhou (passa com `nao_conferido`) e
 *     acima do teto (veta com código, detalhe e mensagem que manda encerrar o turno);
 *  3. o veto diz QUANDO a conta volta a caber (carimbo da mais antiga + janela);
 *  4. o jsonb da organização é lido campo a campo, e o silêncio tem limites.
 *
 * Fora daqui (PR B, precisa de banco e da cadeia): a contagem em `messages`, o silêncio em
 * `conversations`, o aviso na Central e a fiação no turno.
 */
import { describe, expect, it } from 'vitest'

import {
  JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
  CODIGO_DO_TETO_DE_RESPOSTAS,
  SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_MAXIMO,
  SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
  TETO_DE_RESPOSTAS_PADRAO,
  knobsDoTetoDeRespostas,
  lerTetoDoAntiBan,
  tetoDeRespostasGate,
  type RespostasDaConversa,
} from '@/lib/agent/guards/teto-de-respostas'

const COMECO = new Date('2026-11-10T13:00:00Z') // 10h BRT, terça
const MIN = 60_000

function estado(parcial: Partial<RespostasDaConversa>): RespostasDaConversa {
  return {
    porConversa: TETO_DE_RESPOSTAS_PADRAO,
    janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    naJanela: 0,
    maisAntigaEm: null,
    ...parcial,
  }
}

/** Avalia o gate; ausência do campo é o caso "não armado". */
function avalia(e?: RespostasDaConversa) {
  return tetoDeRespostasGate.evaluate(e === undefined ? {} : { tetoDeRespostas: e })
}

/** O veredito, já exigindo que seja veto. */
function veto(e: RespostasDaConversa) {
  const r = avalia(e)
  if (r.pass) throw new Error('esperava veto e o gate passou')
  return r
}

describe('knobs: número inválido cai no padrão conservador', () => {
  it('sem nada informado, vale o padrão (20 em 60 min)', () => {
    expect(knobsDoTetoDeRespostas(null)).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    })
  })

  it('zero e negativo não viram teto: caem no padrão', () => {
    expect(knobsDoTetoDeRespostas({ porConversa: 0, janelaMinutos: -5 })).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    })
  })

  it('fração é arredondada para baixo, sem virar zero', () => {
    expect(knobsDoTetoDeRespostas({ porConversa: 3.9, janelaMinutos: 15 })).toEqual({
      porConversa: 3,
      janelaMinutos: 15,
    })
  })
})

describe('gate: três estados', () => {
  it('ausente (follow-up, template, resposta aprovada): no-op', () => {
    expect(avalia()).toEqual({ pass: true })
  })

  it('armado, leitura falhou (naJanela null): passa com o motivo no trace', () => {
    expect(avalia(estado({ naJanela: null }))).toEqual({ pass: true, skipped: 'nao_conferido' })
  })

  it('abaixo do teto: passa', () => {
    expect(avalia(estado({ naJanela: TETO_DE_RESPOSTAS_PADRAO - 1 }))).toEqual({ pass: true })
  })

  it('no teto: veta com código, detalhe e a janela no texto', () => {
    const r = veto(estado({ naJanela: TETO_DE_RESPOSTAS_PADRAO }))
    expect(r.code).toBe(CODIGO_DO_TETO_DE_RESPOSTAS)
    expect(r.detail).toEqual({
      na_janela: TETO_DE_RESPOSTAS_PADRAO,
      teto: TETO_DE_RESPOSTAS_PADRAO,
      janela_minutos: 60,
    })
    expect(r.reason).toContain(`${TETO_DE_RESPOSTAS_PADRAO} resposta(s)`)
    expect(r.reason).toContain('60 min')
  })

  it('o motivo manda encerrar o turno e NÃO passa a conversa a uma pessoa', () => {
    // Lendo "deixe a conversa para uma pessoa", o modelo chamava request_human_handoff
    // ('infinity'). Com este texto, o modelo encerra o turno.
    const r = veto(estado({ naJanela: TETO_DE_RESPOSTAS_PADRAO }))
    expect(r.reason).toMatch(/Encerre o turno sem chamar nenhuma ferramenta/)
    expect(r.reason).not.toMatch(/pessoa|humano|atendente|equipe assuma/i)
  })
})

describe('o veto diz QUANDO a conta volta a caber', () => {
  it('a mais antiga da janela sai dela W minutos depois de ter entrado', () => {
    // Duas respostas no teto de 2: a mais antiga (50 min atrás) sai da janela em 10 min.
    const r = veto(
      estado({
        porConversa: 2,
        naJanela: 2,
        maisAntigaEm: new Date(COMECO.getTime() - 50 * MIN),
      }),
    )
    expect(r.nextAllowedAt?.toISOString()).toBe(new Date(COMECO.getTime() + 10 * MIN).toISOString())
  })

  it('sem carimbo da mais antiga, o veto sai sem horário (não inventa um)', () => {
    const r = veto(estado({ naJanela: TETO_DE_RESPOSTAS_PADRAO, maisAntigaEm: null }))
    expect(r).not.toHaveProperty('nextAllowedAt')
  })
})

describe('jsonb da organização: lido campo a campo', () => {
  it('organização que nunca configurou lê o padrão, com silêncio de 60 min', () => {
    expect(lerTetoDoAntiBan(null)).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
      silenciarMinutos: SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    })
  })

  it('a chave da organização manda sobre o padrão da instalação', () => {
    expect(
      lerTetoDoAntiBan(
        { por_conversa: 5, janela_minutos: 30, silenciar_minutos: 15 },
        { porConversa: 20, janelaMinutos: 60 },
      ),
    ).toEqual({ porConversa: 5, janelaMinutos: 30, silenciarMinutos: 15 })
  })

  it('jsonb torto cai no padrão campo a campo, e o silêncio acompanha a janela da organização', () => {
    expect(lerTetoDoAntiBan({ por_conversa: 0, janela_minutos: 15 })).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: 15,
      silenciarMinutos: 15,
    })
    expect(lerTetoDoAntiBan('lixo')).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
      silenciarMinutos: SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    })
  })

  it('silêncio nunca é negativo e nunca passa de 24 h (acima disso vira "para sempre")', () => {
    expect(lerTetoDoAntiBan({ silenciar_minutos: -1 }).silenciarMinutos).toBe(
      SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    )
    expect(lerTetoDoAntiBan({ silenciar_minutos: 99_999 }).silenciarMinutos).toBe(
      SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_MAXIMO,
    )
  })
})
