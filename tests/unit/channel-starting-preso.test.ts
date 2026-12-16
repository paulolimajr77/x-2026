// Porte de tests/unit/channel-starting-preso.test.ts do Deskcomm (os casos de health-rules vieram
// para cá).
import { describe, expect, it } from 'vitest'
import {
  decidirStartingPreso,
  INTERVALO_ENTRE_RESTARTS_MS as INTERVALO,
  LIMITE_DE_RESTARTS,
  PRAZO_STARTING_MS as PRAZO,
} from '@/lib/channels/starting-preso'

const agoraMs = Date.parse('2026-12-12T12:00:00.000Z')
const decide = (msNoStatus: number | null, tentativas: number, desdeUltimo: number | null = null) =>
  decidirStartingPreso({
    msNoStatus,
    estado: {
      tentativas,
      ultimoRestartEm: desdeUltimo === null ? null : agoraMs - desdeUltimo,
    },
    agoraMs,
  })

describe('decidirStartingPreso', () => {
  it('limites', () => {
    expect([PRAZO, INTERVALO, LIMITE_DE_RESTARTS]).toEqual([300_000, 300_000, 3])
  })

  it('sem marca de início não acusa; dentro do prazo é boot', () => {
    expect(decide(null, 0)).toEqual({ acao: 'aguardar', motivo: 'sem_relogio' })
    expect(decide(PRAZO - 1, 0)).toEqual({ acao: 'aguardar', motivo: 'dentro_do_prazo' })
  })

  it.each([0, 1, 2])('passou do prazo com %i reinícios: reinicia', (n) => {
    expect(decide(PRAZO, n)).toEqual({ acao: 'reiniciar', tentativas: n + 1 })
  })

  it('a tentativa anterior ganha o intervalo inteiro, também antes de desistir', () => {
    expect(decide(PRAZO, 1, INTERVALO - 1)).toEqual({ acao: 'aguardar', motivo: 'intervalo' })
    expect(decide(PRAZO, 3, INTERVALO - 1)).toEqual({ acao: 'aguardar', motivo: 'intervalo' })
  })

  it('depois de 3 reinícios: desiste', () => {
    expect(decide(PRAZO, 3, INTERVALO)).toEqual({ acao: 'esgotado' })
  })
})
