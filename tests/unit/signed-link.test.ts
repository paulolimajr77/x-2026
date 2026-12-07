// 1.32-F: link de troca de senha vale 1 hora, cobrado pelo app (assinatura HMAC com
// AUTH_LINK_SECRET), porque o servidor de login usa um prazo só para convite e recuperação.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authLinkSecret,
  checkSignedLink,
  RECOVERY_LINK_TTL_SECONDS,
  signedLinkParams,
} from '@/lib/auth/signed-link'

const SECRET = 'segredo-de-teste-com-tamanho-suficiente-123'
const NOW = 1_800_000_000 // segundos

describe('link assinado de troca de senha', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('vale 1 hora', () => {
    expect(RECOVERY_LINK_TTL_SECONDS).toBe(3600)
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(Number(p.exp)).toBe(NOW + 3600)
    expect(p.sig).toMatch(/^[0-9a-f]{64}$/)
  })

  it('link válido dentro da hora', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(checkSignedLink('hash-abc', 'recovery', p.exp, p.sig, SECRET, NOW + 3599)).toBe('valid')
  })

  it('link vencido', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(checkSignedLink('hash-abc', 'recovery', p.exp, p.sig, SECRET, NOW + 3601)).toBe(
      'expired',
    )
  })

  it('prazo adulterado não vale', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    const later = String(Number(p.exp) + 86_400)
    expect(checkSignedLink('hash-abc', 'recovery', later, p.sig, SECRET, NOW + 7200)).toBe(
      'invalid',
    )
  })

  it('token trocado não vale', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(checkSignedLink('hash-xyz', 'recovery', p.exp, p.sig, SECRET, NOW)).toBe('invalid')
  })

  it('tipo trocado não vale', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(checkSignedLink('hash-abc', 'magiclink', p.exp, p.sig, SECRET, NOW)).toBe('invalid')
  })

  it('segredo errado não vale', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(checkSignedLink('hash-abc', 'recovery', p.exp, p.sig, 'outro-segredo', NOW)).toBe(
      'invalid',
    )
  })

  it('sem assinatura ou com lixo não vale', () => {
    expect(checkSignedLink('hash-abc', 'recovery', undefined, undefined, SECRET, NOW)).toBe(
      'invalid',
    )
    expect(checkSignedLink('hash-abc', 'recovery', 'abc', 'zz', SECRET, NOW)).toBe('invalid')
    expect(checkSignedLink('hash-abc', 'recovery', [String(NOW + 10)], ['a'], SECRET, NOW)).toBe(
      'invalid',
    )
  })

  it('sem AUTH_LINK_SECRET, erro claro', () => {
    vi.stubEnv('AUTH_LINK_SECRET', '')
    expect(() => authLinkSecret()).toThrow(/AUTH_LINK_SECRET/)
  })

  it('segredo curto demais é recusado', () => {
    vi.stubEnv('AUTH_LINK_SECRET', 'curto')
    expect(() => authLinkSecret()).toThrow(/AUTH_LINK_SECRET/)
  })

  it('lê AUTH_LINK_SECRET do ambiente', () => {
    vi.stubEnv('AUTH_LINK_SECRET', SECRET)
    expect(authLinkSecret()).toBe(SECRET)
  })
})
