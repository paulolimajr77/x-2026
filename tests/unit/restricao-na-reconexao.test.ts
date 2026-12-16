// Número restrito pede confirmação antes de "Reconectar" (porte do Deskcomm #5892).
import { describe, expect, it } from 'vitest'
import { restricaoQuePedeConfirmacao } from '@/lib/channels/restricao-na-reconexao'

const now = Date.parse('2026-12-15T12:00:00Z')
const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString()
const marked = { restricted_at: ago(1), restricted_code: '463' }
const ask = (channel = marked, conectado = true, confirmou = false) =>
  restricaoQuePedeConfirmacao(channel, { conectado, confirmou, now })

describe('restrição que pede confirmação', () => {
  it.each(['463', '475'])('código %s conectado pede', (restricted_code) => {
    expect(ask({ ...marked, restricted_code })).toBe(restricted_code)
  })
  it('confirmado, desconectado, limpo ou com mais de 24 h: não pede', () => {
    expect(ask(marked, true, true)).toBeNull()
    expect(ask(marked, false)).toBeNull()
    expect(ask({ restricted_at: null, restricted_code: null } as never)).toBeNull()
    expect(ask({ ...marked, restricted_at: ago(25) })).toBeNull()
  })
})
