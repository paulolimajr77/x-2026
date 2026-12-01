import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AUDIT_CONTEXT_HEADER,
  AUDIT_CONTEXT_TTL_SECONDS,
  AUDIT_ORIGINS,
  AUDIT_SIGNATURE_HEADER,
  createAuditFetch,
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

  it('leva o usuário atendido em `sub` (o banco recusa se não for o auth.uid(): wrong_user)', () => {
    const headers = signAuditContext({ origin: 'ui', userId: UX }, SECRET, NOW_MS)
    expect(decode(headers[AUDIT_CONTEXT_HEADER])).toEqual({
      origin: 'ui',
      sub: UX,
      exp: NOW_MS / 1000 + 60,
    })
  })

  it('recusa userId que não é UUID', () => {
    expect(() => signAuditContext({ origin: 'ui', userId: 'x' }, SECRET, NOW_MS)).toThrow(/userId/)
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

type FetchArgs = [RequestInfo | URL, RequestInit | undefined]

function fakeBaseFetch() {
  return vi.fn(async (...args: FetchArgs) => {
    void args
    return new Response('{}', { status: 200 })
  })
}

function sentHeaders(base: ReturnType<typeof fakeBaseFetch>, call: number): Headers {
  return new Headers(base.mock.calls[call][1]?.headers)
}

describe('createAuditFetch', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('assina no momento de cada pedido: dois pedidos com intervalo têm validade e assinatura novas', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    const base = fakeBaseFetch()
    const auditFetch = createAuditFetch({ origin: 'automation' }, SECRET, { fetch: base })

    await auditFetch('http://db.local/rest/v1/a')
    vi.advanceTimersByTime(90_000) // mais que os 60 s de validade
    await auditFetch('http://db.local/rest/v1/b')

    const first = sentHeaders(base, 0)
    const second = sentHeaders(base, 1)
    expect(decode(first.get(AUDIT_CONTEXT_HEADER)!).exp).toBe(NOW_MS / 1000 + 60)
    expect(decode(second.get(AUDIT_CONTEXT_HEADER)!).exp).toBe(NOW_MS / 1000 + 90 + 60)
    expect(second.get(AUDIT_SIGNATURE_HEADER)).not.toBe(first.get(AUDIT_SIGNATURE_HEADER))
    for (const h of [first, second]) {
      expect(h.get(AUDIT_SIGNATURE_HEADER)).toBe(
        createHmac('sha256', SECRET).update(h.get(AUDIT_CONTEXT_HEADER)!).digest('hex'),
      )
    }
  })

  it('preserva os cabeçalhos do pedido e sobrescreve um contexto forjado', async () => {
    const base = fakeBaseFetch()
    const auditFetch = createAuditFetch({ origin: 'api' }, SECRET, {
      fetch: base,
      now: () => NOW_MS,
    })
    await auditFetch('http://db.local/rest/v1/a', {
      headers: { apikey: 'chave-falsa', [AUDIT_CONTEXT_HEADER]: 'forjado' },
    })
    const h = sentHeaders(base, 0)
    expect(h.get('apikey')).toBe('chave-falsa')
    expect(decode(h.get(AUDIT_CONTEXT_HEADER)!).origin).toBe('api')
  })

  it('mantém os cabeçalhos de um Request passado sem init', async () => {
    const base = fakeBaseFetch()
    const auditFetch = createAuditFetch({ origin: 'api' }, SECRET, {
      fetch: base,
      now: () => NOW_MS,
    })
    await auditFetch(new Request('http://db.local/x', { headers: { authorization: 'Bearer t' } }))
    const h = sentHeaders(base, 0)
    expect(h.get('authorization')).toBe('Bearer t')
    expect(h.get(AUDIT_SIGNATURE_HEADER)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('recusa origem fora da lista e segredo curto ao ser criado', () => {
    expect(() =>
      createAuditFetch({ origin: 'root' as AuditContext['origin'] }, SECRET, {
        fetch: fakeBaseFetch(),
      }),
    ).toThrow(/origem/i)
    expect(() => createAuditFetch({ origin: 'ui' }, 'curto', { fetch: fakeBaseFetch() })).toThrow(
      /segredo/i,
    )
  })
})

describe('withAuditContext', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('cria o cliente com um fetch que assina cada pedido e roda fn com ele', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    const base = fakeBaseFetch()
    const client = { name: 'cliente-falso' }
    let captured: typeof fetch | undefined
    const createClient = vi.fn((auditFetch: typeof fetch) => {
      captured = auditFetch
      return client
    })
    const result = await withAuditContext(
      createClient,
      { origin: 'automation', ip: '192.0.2.20' },
      async (db) => {
        expect(db).toBe(client)
        await captured!('http://db.local/1')
        vi.advanceTimersByTime(120_000) // fn demorada: pedido depois de 2 min
        await captured!('http://db.local/2')
        return 42
      },
      { secret: SECRET, fetch: base },
    )
    expect(result).toBe(42)
    expect(createClient).toHaveBeenCalledTimes(1)
    expect(decode(sentHeaders(base, 0).get(AUDIT_CONTEXT_HEADER)!)).toEqual({
      origin: 'automation',
      ip: '192.0.2.20',
      exp: NOW_MS / 1000 + 60,
    })
    // o pedido tardio leva um contexto ainda válido no momento do envio
    expect(decode(sentHeaders(base, 1).get(AUDIT_CONTEXT_HEADER)!).exp).toBe(
      NOW_MS / 1000 + 120 + 60,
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
    const base = fakeBaseFetch()
    await withAuditContext(
      (f: typeof fetch) => f,
      { origin: 'ui' },
      async (f) => {
        await f('http://db.local/1')
      },
      { fetch: base, now: () => NOW_MS },
    )
    const h = sentHeaders(base, 0)
    expect(h.get(AUDIT_SIGNATURE_HEADER)).toBe(
      createHmac('sha256', SECRET).update(h.get(AUDIT_CONTEXT_HEADER)!).digest('hex'),
    )
  })

  it('sem segredo no ambiente, falha antes de criar o cliente', async () => {
    vi.stubEnv('AUDIT_CONTEXT_SECRET', '')
    const createClient = vi.fn(() => ({}))
    await expect(withAuditContext(createClient, { origin: 'ui' }, async () => 1)).rejects.toThrow(
      /AUDIT_CONTEXT_SECRET/,
    )
    expect(createClient).not.toHaveBeenCalled()
  })
})
