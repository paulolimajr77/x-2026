import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { constantTimeEqual, signActiveOrgCookie, verifyActiveOrgCookie } from '@/lib/tenancy/cookie'

const SECRET = 'segredo-falso-do-teste-cookie-0123456789'
const USER = '0a000000-0000-4000-8000-000000000004'
const ORG = '0b000000-0000-4000-8000-000000000002'

describe('constantTimeEqual', () => {
  it('iguais: true; diferentes (mesmo tamanho ou não): false', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true)
    expect(constantTimeEqual('abc', 'abd')).toBe(false)
    expect(constantTimeEqual('abc', 'abcd')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(true)
  })
})

describe('cookie active_org', () => {
  it('formato <orgId>.<hmac hex> com HMAC-SHA256 de usuário e clínica', () => {
    const value = signActiveOrgCookie(USER, ORG, SECRET)
    const expected = createHmac('sha256', SECRET)
      .update(`active_org:v1:${USER}:${ORG}`, 'utf8')
      .digest('hex')
    expect(value).toBe(`${ORG}.${expected}`)
  })

  it('verifica e devolve o id da clínica', () => {
    expect(verifyActiveOrgCookie(signActiveOrgCookie(USER, ORG, SECRET), USER, SECRET)).toBe(ORG)
  })

  it('recusa assinatura errada, outro usuário, lixo e id que não é UUID', () => {
    const good = signActiveOrgCookie(USER, ORG, SECRET)
    expect(verifyActiveOrgCookie(good.slice(0, -1) + '0', USER, SECRET)).toBeNull()
    expect(verifyActiveOrgCookie(good, '0a000000-0000-4000-8000-000000000001', SECRET)).toBeNull()
    expect(verifyActiveOrgCookie(undefined, USER, SECRET)).toBeNull()
    expect(verifyActiveOrgCookie('', USER, SECRET)).toBeNull()
    expect(verifyActiveOrgCookie(ORG, USER, SECRET)).toBeNull()
    expect(verifyActiveOrgCookie('a.b.c', USER, SECRET)).toBeNull()
    const notUuid = 'nao-e-uuid'
    const sig = createHmac('sha256', SECRET)
      .update(`active_org:v1:${USER}:${notUuid}`, 'utf8')
      .digest('hex')
    expect(verifyActiveOrgCookie(`${notUuid}.${sig}`, USER, SECRET)).toBeNull()
  })

  it('recusa assinar com segredo curto', () => {
    expect(() => signActiveOrgCookie(USER, ORG, 'curto')).toThrow(/AUTH_COOKIE_SECRET/)
  })
})
