// Forma da cadeia antes de enviar (porte de before-send-chain-shape.test.ts do Deskcomm). Ordem,
// tamanho, versão e unicidade: mudar a cadeia de propósito deixa este teste vermelho PRIMEIRO, e é
// o sinal de que a mudança foi vista, não presumida.
import { describe, expect, it } from 'vitest'
import { BEFORE_SEND_CHAIN_VERSION, BEFORE_SEND_GATES } from '@/lib/agent/guards/before-send'

// A ordem é lei: "stop primeiro" é invariante de segurança; a apresentação é a última porque só
// vale para o texto que vai de fato sair. Cada trava nova de um PR seguinte entra aqui e sobe a versão.
const ORDEM = [
  'stop',
  'lgpd',
  'pacing',
  'messaging_window',
  'teto_de_respostas',
  'interlocutor_automatico',
  'spinning',
  'promise',
  'concessao_sem_lastro',
  'semantic_promise',
  'case_promise',
  'internal_vocabulary',
  'clinical_claim',
  'health_data',
  'commercial_restriction',
  'agenda_stall',
  'horario_da_agenda',
  'registro_sem_efeito',
  'disclosure',
]

describe('forma da cadeia antes de enviar', () => {
  it('mantém a ordem declarada', () => {
    expect(BEFORE_SEND_GATES.map((g) => g.name)).toEqual(ORDEM)
  })

  it('o stop é sempre o primeiro (veto irrevogável)', () => {
    expect(BEFORE_SEND_GATES[0]?.name).toBe('stop')
  })

  it('não repete trava', () => {
    const nomes = BEFORE_SEND_GATES.map((g) => g.name)
    expect(new Set(nomes).size).toBe(nomes.length)
  })

  it('tem o tamanho esperado', () => {
    expect(BEFORE_SEND_GATES).toHaveLength(ORDEM.length)
  })

  it('a versão da cadeia é a esperada (muda junto com a ordem)', () => {
    expect(BEFORE_SEND_CHAIN_VERSION).toBe(4)
  })
})
