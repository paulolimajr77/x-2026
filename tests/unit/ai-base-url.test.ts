import { describe, expect, it } from 'vitest'
import { parseAiBaseUrl } from '@/lib/ai/base-url'

describe('parseAiBaseUrl', () => {
  it.each(['https://api.exemplo.com/v1', 'https://api.exemplo.com/v1/'])(
    'aceita %s e devolve sem barra final',
    (raw) => {
      expect(parseAiBaseUrl(raw)).toEqual({ ok: true, url: 'https://api.exemplo.com/v1' })
    },
  )

  it.each([
    ['http://x.exemplo.com', 'scheme'],
    ['ftp://x.exemplo.com', 'scheme'],
    ['https://u:p@x.exemplo.com', 'credentials'],
    ['https://x.exemplo.com/v1?a=1', 'query'],
    ['https://x.exemplo.com/v1#x', 'query'],
    ['https://x.exemplo.com:8080', 'port'],
    ['https://localhost', 'host'],
    ['https://127.0.0.1', 'host'],
    ['https://169.254.169.254', 'host'],
    ['https://[::1]', 'host'],
    ['https://2130706433', 'host'],
    ['https://0x7f.0.0.1', 'host'],
    ['https://db.internal', 'host'],
    ['https://impressora.local', 'host'],
    ['https://app.localhost', 'host'],
    ['https://supabase-kong', 'host'],
  ])('recusa %s (%s)', (raw, reason) => {
    expect(parseAiBaseUrl(raw)).toEqual({ ok: false, reason })
  })

  // Ponto no fim do host é o mesmo host.
  it.each(['https://db.internal.', 'https://localhost.', 'https://supabase-kong.'])(
    'recusa %s (host)',
    (raw) => {
      expect(parseAiBaseUrl(raw)).toEqual({ ok: false, reason: 'host' })
    },
  )

  it('recusa vazio', () => {
    expect(parseAiBaseUrl('').ok).toBe(false)
  })
})
