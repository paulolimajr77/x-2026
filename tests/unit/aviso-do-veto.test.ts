/**
 * Recorte 2 do #636 (porte para o Clinic-AI, parte pura). O que o veto dispara.
 *
 * 1. A decisão é pura: `avisosDoVeto` diz quais avisos um veto pede.
 * 2. Nada enviado e prévia não geram aviso: a decisão tem de devolver lista vazia.
 * 3. O executor faz o que a decisão pediu, na ordem da lista, e uma falha não derruba o resto.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  avisarEquipePeloVeto,
  avisosDoVeto,
  type Avisar,
  type DadosDoVeto,
  type LogDoVeto,
} from '@/lib/agent/guards/aviso-do-veto'

const CODIGOS_DA_REDE = ['janela_da_rede_fechada', 'teto_da_rede', 'reserva_da_equipe']

describe('a decisão do aviso é pura', () => {
  it('envio que saiu não dispara aviso nenhum', () => {
    expect(
      avisosDoVeto({ status: 'sent', isPreview: false, codigosDoLimiteDaRede: CODIGOS_DA_REDE }),
    ).toEqual([])
  })

  it('veto do teto de respostas pede o aviso do teto', () => {
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo: 'teto_de_respostas',
        isPreview: false,
        codigosDoLimiteDaRede: CODIGOS_DA_REDE,
      }),
    ).toEqual(['teto_de_respostas'])
  })

  it('veto do interlocutor automático pede o aviso dele', () => {
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo: 'interlocutor_automatico',
        isPreview: false,
        codigosDoLimiteDaRede: CODIGOS_DA_REDE,
      }),
    ).toEqual(['interlocutor_automatico'])
  })

  it.each(CODIGOS_DA_REDE)('veto de limite da rede (%s) pede o aviso da rede', (codigo) => {
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo,
        isPreview: false,
        codigosDoLimiteDaRede: CODIGOS_DA_REDE,
      }),
    ).toEqual(['limite_da_rede'])
  })

  it('veto comum (stop, LGPD, janela) não inventa aviso', () => {
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo: 'opted_out',
        isPreview: false,
        codigosDoLimiteDaRede: CODIGOS_DA_REDE,
      }),
    ).toEqual([])
  })

  it('sem códigos de rede informados, um código de rede não pede aviso', () => {
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo: 'teto_da_rede',
        isPreview: false,
        codigosDoLimiteDaRede: [],
      }),
    ).toEqual([])
  })

  it('prévia nunca avisa a equipe, ela não toca no canal', () => {
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo: 'teto_de_respostas',
        isPreview: true,
        codigosDoLimiteDaRede: CODIGOS_DA_REDE,
      }),
    ).toEqual([])
    expect(
      avisosDoVeto({
        status: 'vetoed',
        codigo: 'teto_da_rede',
        isPreview: true,
        codigosDoLimiteDaRede: CODIGOS_DA_REDE,
      }),
    ).toEqual([])
  })
})

describe('o executor faz o que a decisão diz, e só isso', () => {
  const log = () => ({ warn: vi.fn<LogDoVeto['warn']>() })

  const base = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    codigo: 'teto_de_respostas',
    mensagem: 'veto',
    teto: { porConversa: 10, janelaMinutos: 60, silenciarMinutos: 0 },
    pistas: 0,
    familias: [] as const,
  }

  it('lista vazia = nenhuma entrega chamada', async () => {
    const avisar = vi.fn<Avisar>(async () => {})
    await avisarEquipePeloVeto({ ...base, avisos: [], log: log() }, avisar)
    expect(avisar).not.toHaveBeenCalled()
  })

  it('aviso do teto entrega só o aviso do teto, com os dados do veto', async () => {
    const avisar = vi.fn<Avisar>(async () => {})
    await avisarEquipePeloVeto({ ...base, avisos: ['teto_de_respostas'], log: log() }, avisar)
    expect(avisar).toHaveBeenCalledTimes(1)
    const [aviso, dados] = avisar.mock.calls[0] as [string, DadosDoVeto]
    expect(aviso).toBe('teto_de_respostas')
    expect(dados).toMatchObject({
      organizationId: 'org-1',
      conversationId: 'conv-1',
      teto: base.teto,
    })
    expect(dados).not.toHaveProperty('avisos')
    expect(dados).not.toHaveProperty('log')
  })

  it('aviso do interlocutor leva as pistas e as famílias medidas', async () => {
    const avisar = vi.fn<Avisar>(async () => {})
    await avisarEquipePeloVeto(
      { ...base, avisos: ['interlocutor_automatico'], pistas: 3, familias: ['menu'], log: log() },
      avisar,
    )
    const [, dados] = avisar.mock.calls[0] as [string, DadosDoVeto]
    expect(dados).toMatchObject({ pistas: 3, familias: ['menu'] })
  })

  it('segue a ordem da lista e uma falha não impede o aviso seguinte', async () => {
    const chamados: string[] = []
    const avisar: Avisar = async (aviso) => {
      chamados.push(aviso)
      if (aviso === 'teto_de_respostas') throw new Error('central fora do ar')
    }
    const registro = log()
    await expect(
      avisarEquipePeloVeto(
        { ...base, avisos: ['teto_de_respostas', 'limite_da_rede'], log: registro },
        avisar,
      ),
    ).resolves.toBeUndefined()
    expect(chamados).toEqual(['teto_de_respostas', 'limite_da_rede'])
    expect(registro.warn).toHaveBeenCalledWith(
      'aviso de veto não entregue (o turno segue)',
      expect.objectContaining({ aviso: 'teto_de_respostas', error: 'central fora do ar' }),
    )
  })
})
