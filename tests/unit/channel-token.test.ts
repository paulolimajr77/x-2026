import { describe, expect, it } from 'vitest'
import { hashWebhookToken, newWebhookToken } from '@/lib/channels/token'

describe('newWebhookToken / hashWebhookToken', () => {
  it('o token tem 43 caracteres base64url e o hash 64 hex minúsculos', () => {
    const { token, hash } = newWebhookToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('tokens diferentes a cada chamada', () => {
    const tokens = new Set(Array.from({ length: 20 }, () => newWebhookToken().token))
    expect(tokens.size).toBe(20)
  })

  it('o hash é estável: o mesmo token dá sempre o mesmo hash', () => {
    expect(hashWebhookToken('abc')).toBe(hashWebhookToken('abc'))
    expect(hashWebhookToken('abc')).not.toBe(hashWebhookToken('abd'))
  })

  it('hashWebhookToken(token) é o hash devolvido por newWebhookToken', () => {
    const { token, hash } = newWebhookToken()
    expect(hashWebhookToken(token)).toBe(hash)
  })

  it('o hash é sha256 hex (valor conhecido)', () => {
    expect(hashWebhookToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})
