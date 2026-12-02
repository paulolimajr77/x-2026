import { afterEach, describe, expect, it, vi } from 'vitest'
import { logError, sanitizeForLog } from '@/lib/observability/log-error'

describe('sanitizeForLog', () => {
  it('troca e-mail', () => {
    expect(sanitizeForLog('falha para ana@x.pt')).toBe('falha para [email]')
  })
  it('troca telefone', () => {
    expect(sanitizeForLog('tel +351 912 345 678')).toBe('tel [num]')
  })
  it('esconde a query string', () => {
    expect(sanitizeForLog('/auth/confirm?token_hash=abc')).toBe('/auth/confirm?[…]')
  })
  it('troca JWT', () => {
    const out = sanitizeForLog('Bearer eyJhbGciOi.eyJzdWIi.c2ln')
    expect(out).toContain('[token]')
    expect(out).not.toContain('eyJ')
  })
  it('troca sequência longa de hex/base64', () => {
    expect(sanitizeForLog('chave ' + 'a1b2c3d4'.repeat(5))).toBe('chave [token]')
  })
  it('mantém UUID', () => {
    const t = 'org 6f1c2d3e-0000-4000-8000-000000000001'
    expect(sanitizeForLog(t)).toBe(t)
  })
})

describe('logError', () => {
  afterEach(() => vi.restoreAllMocks())

  it('escreve uma linha JSON sem dado pessoal', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    logError(new Error('x ana@x.pt'), { route: '/pacientes?q=ana', method: 'GET', digest: 'd1', orgId: 'o1' })
    expect(spy).toHaveBeenCalledTimes(1)
    const o = JSON.parse(spy.mock.calls[0][0] as string)
    expect(o.route).toBe('/pacientes')
    expect(o.message).toBe('x [email]')
    expect(o.level).toBe('error')
    expect(o.digest).toBe('d1')
    expect(o).not.toHaveProperty('body')
    expect(o.stack).not.toContain('ana@x.pt')
  })

  it('limita a pilha a 10 linhas e aceita valor que não é Error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const e = new Error('m')
    e.stack = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n')
    logError(e, {})
    expect(JSON.parse(spy.mock.calls[0][0] as string).stack.split('\n')).toHaveLength(10)
    logError('texto solto', {})
    expect(JSON.parse(spy.mock.calls[1][0] as string).message).toBe('texto solto')
  })
})
