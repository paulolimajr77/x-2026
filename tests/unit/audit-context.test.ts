import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  AUDIT_CONTEXT_HEADER,
  AUDIT_CONTEXT_TTL_SECONDS,
  AUDIT_ORIGINS,
  AUDIT_SIGNATURE_HEADER,
  signAuditContext,
  withAuditContext,
  type AuditContext,
} from '@/lib/audit/context'

// Segredo FALSO, só deste teste.
const SECRET = 'segredo-falso-do-teste-unitario-0123456789'
const NOW_MS = Date.UTC(2026, 11, 1, 12, 0, 0)
const UX = '20000000-0000-4000-8000-000000000003'
const UY = '20000000-0000-4000-8000-000000000004'

function decode(headerValue: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(headerValue, 'base64url').toString('utf8'))
}

describe('AUDIT_ORIGINS', () => {
  it('lista as mesmas origens do banco', () => {
    expect([...AUDIT_ORIGINS]).toEqual([
      'ui',
      'ai_agent',
      'assistant',
      'api',
      'automation',
      'system',
      'support',
    ])
  })
})

describe('signAuditContext', () => {
  const ctx: AuditContext = {
    origin: 'assistant',
    ip: '192.0.2.10',
    userAgent: 'servidor-app',
    requestedBy: UX,
    confirmedBy: UY,
  }

  it('mapeia o contexto para os campos do cabeçalho, com validade de 60 s', () => {
    const headers = signAuditContext(ctx, SECRET, NOW_MS)
    expect(Object.keys(headers).sort()).toEqual(
      [AUDIT_CONTEXT_HEADER, AUDIT_SIGNATURE_HEADER].sort(),
    )
    expect(AUDIT_CONTEXT_HEADER).toBe('x-audit-context')
    expect(AUDIT_SIGNATURE_HEADER).toBe('x-audit-signature')
    expect(decode(headers[AUDIT_CONTEXT_HEADER])).toEqual({
      origin: 'assistant',
      ip: '192.0.2.10',
      userAgent: 'servidor-app',
      requestedBy: UX,
      confirmedBy: UY,
      exp: NOW_MS / 1000 + 60,
    })
    expect(AUDIT_CONTEXT_TTL_SECONDS).toBe(60)
  })

  it('omite campos não informados', () => {
    const headers = signAuditContext({ origin: 'ui' }, SECRET, NOW_MS)
    expect(decode(headers[AUDIT_CONTEXT_HEADER])).toEqual({ origin: 'ui', exp: NOW_MS / 1000 + 60 })
  })

  it('a assinatura confere com um HMAC-SHA256 calculado à parte', () => {
    const headers = signAuditContext(ctx, SECRET, NOW_MS)
    const expected = createHmac('sha256', SECRET)
      .update(headers[AUDIT_CONTEXT_HEADER], 'utf8')
      .digest('hex')
    expect(headers[AUDIT_SIGNATURE_HEADER]).toBe(expected)
    expect(headers[AUDIT_SIGNATURE_HEADER]).toMatch(/^[0-9a-f]{64}$/)
  })

  it('o contexto é base64url (sem +, / nem =)', () => {
    const headers = signAuditContext({ ...ctx, userAgent: '???>>>~~~' }, SECRET, NOW_MS)
    expect(headers[AUDIT_CONTEXT_HEADER]).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('recusa origem fora da lista', () => {
    expect(() =>
      signAuditContext({ origin: 'root' as AuditContext['origin'] }, SECRET, NOW_MS),
    ).toThrow(/origem/i)
  })

  it('recusa segredo ausente ou curto', () => {
    expect(() => signAuditContext({ origin: 'ui' }, '', NOW_MS)).toThrow(/segredo/i)
    expect(() => signAuditContext({ origin: 'ui' }, 'curto', NOW_MS)).toThrow(/segredo/i)
  })

  it('recusa requestedBy/confirmedBy que não são UUID e IP inválido', () => {
    expect(() => signAuditContext({ origin: 'api', requestedBy: 'x' }, SECRET, NOW_MS)).toThrow(
      /requestedBy/,
    )
    expect(() => signAuditContext({ origin: 'api', confirmedBy: 'x' }, SECRET, NOW_MS)).toThrow(
      /confirmedBy/,
    )
    expect(() => signAuditContext({ origin: 'api', ip: '999.1.1.1' }, SECRET, NOW_MS)).toThrow(
      /ip/i,
    )
  })

  it('assistente exige quem pediu e quem confirmou', () => {
    expect(() =>
      signAuditContext({ origin: 'assistant', requestedBy: UX }, SECRET, NOW_MS),
    ).toThrow(/confirm/i)
    expect(() =>
      signAuditContext({ origin: 'assistant', confirmedBy: UY }, SECRET, NOW_MS),
    ).toThrow(/requestedBy/)
  })
})

describe('withAuditContext', () => {
  it('cria o cliente com os cabeçalhos assinados e roda fn com ele', async () => {
    const client = { name: 'cliente-falso' }
    const createClient = vi.fn((headers: Record<string, string>) => {
      void headers
      return client
    })
    const result = await withAuditContext(
      createClient,
      { origin: 'automation', ip: '192.0.2.20' },
      async (db) => {
        expect(db).toBe(client)
        return 42
      },
      { secret: SECRET, now: () => NOW_MS },
    )
    expect(result).toBe(42)
    expect(createClient).toHaveBeenCalledTimes(1)
    const headers = createClient.mock.calls[0][0]
    expect(decode(headers[AUDIT_CONTEXT_HEADER])).toEqual({
      origin: 'automation',
      ip: '192.0.2.20',
      exp: NOW_MS / 1000 + 60,
    })
    expect(headers[AUDIT_SIGNATURE_HEADER]).toBe(
      createHmac('sha256', SECRET).update(headers[AUDIT_CONTEXT_HEADER]).digest('hex'),
    )
  })

  it('recusa origem fora da lista ANTES de criar o cliente ou rodar fn', async () => {
    const createClient = vi.fn(() => ({}))
    const fn = vi.fn(async () => 1)
    await expect(
      withAuditContext(createClient, { origin: 'hacker' as AuditContext['origin'] }, fn, {
        secret: SECRET,
      }),
    ).rejects.toThrow(/origem/i)
    expect(createClient).not.toHaveBeenCalled()
    expect(fn).not.toHaveBeenCalled()
  })

  it('usa AUDIT_CONTEXT_SECRET do ambiente quando não recebe segredo', async () => {
    vi.stubEnv('AUDIT_CONTEXT_SECRET', SECRET)
    try {
      const createClient = vi.fn((headers: Record<string, string>) => headers)
      const headers = await withAuditContext(createClient, { origin: 'ui' }, async (h) => h, {
        now: () => NOW_MS,
      })
      expect(headers[AUDIT_SIGNATURE_HEADER]).toBe(
        createHmac('sha256', SECRET).update(headers[AUDIT_CONTEXT_HEADER]).digest('hex'),
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('sem segredo no ambiente, falha antes de criar o cliente', async () => {
    vi.stubEnv('AUDIT_CONTEXT_SECRET', '')
    try {
      const createClient = vi.fn(() => ({}))
      await expect(withAuditContext(createClient, { origin: 'ui' }, async () => 1)).rejects.toThrow(
        /AUDIT_CONTEXT_SECRET/,
      )
      expect(createClient).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
