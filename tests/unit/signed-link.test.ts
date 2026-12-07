// 1.32-F: link de troca de senha vale 1 hora, cobrado pelo app (assinatura HMAC com
// AUTH_LINK_SECRET), porque o servidor de login usa um prazo só para convite e recuperação.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authLinkSecret,
  checkSignedLink,
  emailLinkUsable,
  RECOVERY_LINK_TTL_SECONDS,
  signedAcceptUrl,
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

// Achado da revisão de segurança: no servidor de login, `recovery` e `magiclink` usam o MESMO
// token. Trocar type=recovery por magiclink no link pularia o prazo de 1 hora. Por isso o link de
// entrada (magiclink) também é assinado (24 h) e conferido; só o convite (outro token) fica livre.
describe('links que dividem o token da troca de senha', () => {
  it('magiclink assinado vale 24 horas', () => {
    const p = signedLinkParams('hash-abc', 'magiclink', SECRET, NOW)
    expect(Number(p.exp)).toBe(NOW + 86_400)
    expect(checkSignedLink('hash-abc', 'magiclink', p.exp, p.sig, SECRET, NOW + 86_399)).toBe(
      'valid',
    )
  })

  it('assinatura da troca de senha não serve como magiclink', () => {
    const p = signedLinkParams('hash-abc', 'recovery', SECRET, NOW)
    expect(checkSignedLink('hash-abc', 'magiclink', p.exp, p.sig, SECRET, NOW)).toBe('invalid')
  })

  it('emailLinkUsable: recovery e magiclink exigem assinatura; convite não', () => {
    vi.stubEnv('AUTH_LINK_SECRET', SECRET)
    expect(emailLinkUsable('h', 'recovery', undefined, undefined)).toBe(false)
    expect(emailLinkUsable('h', 'magiclink', undefined, undefined)).toBe(false)
    expect(emailLinkUsable('h', 'invite', undefined, undefined)).toBe(true)
    const now = Math.floor(Date.now() / 1000)
    const rec = signedLinkParams('h', 'recovery', SECRET, now)
    expect(emailLinkUsable('h', 'recovery', rec.exp, rec.sig)).toBe(true)
    expect(emailLinkUsable('h', 'magiclink', rec.exp, rec.sig)).toBe(false)
  })

  it('signedAcceptUrl assina recovery (1 h) e magiclink (24 h), não o convite', () => {
    vi.stubEnv('AUTH_LINK_SECRET', SECRET)
    const org = 'a1510000-0000-4000-8000-00000000000a'
    const now = Math.floor(Date.now() / 1000)
    const rec = new URL(signedAcceptUrl('https://c.pt', 'h1', 'recovery'))
    expect(rec.pathname).toBe('/auth/accept')
    expect(Number(rec.searchParams.get('exp')) - now).toBeGreaterThanOrEqual(3600)
    expect(Number(rec.searchParams.get('exp')) - now).toBeLessThanOrEqual(3605)
    const magic = new URL(signedAcceptUrl('https://c.pt', 'h2', 'magiclink', org))
    expect(magic.searchParams.get('org')).toBe(org)
    expect(Number(magic.searchParams.get('exp')) - now).toBeGreaterThanOrEqual(86_400)
    expect(
      emailLinkUsable(
        'h2',
        'magiclink',
        magic.searchParams.get('exp'),
        magic.searchParams.get('sig'),
      ),
    ).toBe(true)
    const invite = new URL(signedAcceptUrl('https://c.pt', 'h3', 'invite', org))
    expect(invite.searchParams.has('exp')).toBe(false)
    expect(invite.searchParams.has('sig')).toBe(false)
  })
})
