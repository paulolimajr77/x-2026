// callModel (2.7): queda por falha de conta, avisos e o endereço de cada chave.
// Modelo falso (ai/test) e banco falso: nada sai pela internet.
import { APICallError, generateText, jsonSchema, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { callModel, providerModel, type CallRequest, type ModelStep } from '@/lib/ai/call'
import { resolveAiChain, type AiStep } from '@/lib/ai/resolve'
import type { sendEmail } from '@/lib/email/send'
import type { AppSupabaseClient } from '@/lib/supabase/types'

vi.mock('@/lib/ai/resolve', () => ({ resolveAiChain: vi.fn() }))

type Source = 'included' | 'own'
type Doer = () => unknown
type UsageRow = Record<string, unknown> & { source: Source; status: string }

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const REQ: CallRequest = {
  organizationId: ORG,
  point: 'agent_turn',
  purpose: 'turn',
  system: 'SEGREDO-DO-SISTEMA',
  messages: [{ role: 'user', content: 'SEGREDO-DA-MENSAGEM' }],
}
const REPLY = 'Resposta de teste.'

const step = (source: Source): AiStep => ({
  usable: true,
  source,
  origin: 'default',
  credentialId: `cred-${source}`,
  provider: 'openai',
  model: `modelo-${source}`,
  apiKey: `sk-${source}-segredo`,
  baseUrl: null,
})

function chain(steps: AiStep[]) {
  vi.mocked(resolveAiChain).mockResolvedValue({
    ok: true,
    organizationId: ORG,
    point: 'agent_turn',
    moduleKey: 'ai_agent',
    allowanceUsdCents: 2000,
    steps,
  })
}

type DbOptions = {
  unpriced?: string[]
  reserve?: 'ok' | 'no_allowance' | 'budget_exhausted'
  alert?: 80 | 100 | null
  firstToday?: boolean
  platformFirst?: boolean
}

let events: string[] = []

function fakeDb(options: DbOptions = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const answer = (name: string, args: Record<string, unknown>): unknown => {
    switch (name) {
      case 'ai_price_of':
        if (options.unpriced?.includes(args.p_model as string)) return []
        return [
          {
            input_micros_per_mtok: 2_500_000,
            output_micros_per_mtok: 5_000_000,
            cached_input_micros_per_mtok: null,
            long_threshold_tokens: null,
            long_input_micros_per_mtok: null,
            long_output_micros_per_mtok: null,
            long_cached_input_micros_per_mtok: null,
          },
        ]
      case 'ai_reserve': {
        const outcome = options.reserve ?? 'ok'
        return [{ reservation_id: outcome === 'ok' ? 'reserva-1' : null, outcome }]
      }
      case 'ai_settle':
        return {
          usage_id: 'uso-1',
          alert: options.alert ?? null,
          used_micros: 16_000_000,
          allowance_usd_cents: 2000,
        }
      case 'ai_note_fallback':
        return {
          first_today: options.firstToday ?? true,
          label: args.p_source === 'own' ? 'Principal' : null,
          used_micros: 0,
          allowance_usd_cents: 2000,
          platform_first: options.platformFirst ?? false,
        }
      case 'ai_dry_recipients':
        return [{ email: 'plataforma@a.local', locale: 'pt-BR' }]
      case 'ai_alert_recipients':
        return [
          { email: 'dona@a.local', locale: 'pt-PT', clinic_name: 'Clínica A' },
          { email: 'socio@a.local', locale: 'pt-BR', clinic_name: 'Clínica A' },
        ]
      default:
        throw new Error(`rpc inesperada: ${name}`)
    }
  }
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    events.push(name)
    return { data: answer(name, args), error: null }
  }
  const of = (name: string) => calls.filter((c) => c.name === name).map((c) => c.args)
  return {
    client: { rpc } as unknown as AppSupabaseClient,
    calls,
    of,
    rows: () => of('ai_settle').map((a) => a.p_usage as UsageRow),
  }
}

const usage = (input = 1000, output = 500) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
})
const reply = () => ({
  content: [{ type: 'text', text: REPLY }],
  finishReason: { unified: 'stop', raw: undefined },
  usage: usage(),
  warnings: [],
})
const toolCall = (toolName: string) => ({
  content: [{ type: 'tool-call', toolCallId: 'c1', toolName, input: '{}' }],
  finishReason: { unified: 'tool-calls', raw: undefined },
  usage: usage(),
  warnings: [],
})
const httpError = (statusCode: number | undefined, message = 'falhou') =>
  new APICallError({
    message,
    url: 'https://x',
    requestBodyValues: {},
    statusCode,
    isRetryable: false,
  })
const fail =
  (statusCode: number | undefined, message?: string): Doer =>
  () => {
    throw httpError(statusCode, message)
  }
/** Respostas em sequência; a última se repete. */
const seq = (...doers: Doer[]): Doer => {
  let i = 0
  return () => doers[Math.min(i++, doers.length - 1)]()
}

const mock = (doer: Doer) =>
  new MockLanguageModelV4({
    doGenerate: (async () => {
      events.push('modelo')
      return doer()
    }) as unknown as MockLanguageModelV4['doGenerate'],
  })

function setup(doers: Partial<Record<Source, Doer>> = {}) {
  const models = {
    included: mock(doers.included ?? reply),
    own: mock(doers.own ?? reply),
  }
  const model = vi.fn((s: ModelStep) => models[s.source])
  const send = vi.fn<typeof sendEmail>(async () => ({ ok: true, id: '1' }))
  return {
    models,
    model,
    send,
    deps: { model, sendEmail: send },
    used: () => model.mock.calls.map(([s]) => s.source),
    calledIncluded: () => models.included.doGenerateCalls.length,
    calledOwn: () => models.own.doGenerateCalls.length,
  }
}

beforeEach(() => {
  events = []
  vi.mocked(resolveAiChain).mockReset()
})

describe('queda por falha de conta', () => {
  async function expectFallback(from: Source, to: Source, doer: Doer, timeoutMs?: number) {
    chain([step(from), step(to)])
    const db = fakeDb()
    const t = setup({ [from]: doer })

    const result = await callModel(db.client, REQ, { ...t.deps, timeoutMs })

    expect(result).toMatchObject({ ok: true, source: to, fellBackFrom: [{ source: from }] })
    expect(t.used()).toEqual([from, to])
    const [error, ok] = db.rows()
    expect(error).toMatchObject({ source: from, status: 'error' })
    expect(ok).toMatchObject({ source: to, status: 'ok', fallback_from: from })
    expect(ok.fallback_reason).toMatch(/^[a-z_]{1,40}$/)
  }

  it.each([401, 402, 403, 404, 429, 500, 503])('HTTP %i na chave própria cai', async (code) => {
    await expectFallback('own', 'included', fail(code))
  })

  it.each([401, 429, 500])('HTTP %i na IA incluída cai para a chave própria', async (code) => {
    await expectFallback('included', 'own', fail(code))
  })

  it('falha de rede cai', async () => {
    await expectFallback('own', 'included', fail(undefined, 'fetch failed'))
  })

  it('tempo esgotado cai', async () => {
    chain([step('own'), step('included')])
    const db = fakeDb()
    const t = setup()
    t.models.own.doGenerate = ({ abortSignal }) =>
      new Promise((_, reject) => {
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))
      })

    const result = await callModel(db.client, REQ, { ...t.deps, timeoutMs: 30 })

    expect(result).toMatchObject({ ok: true, source: 'included' })
    expect(db.rows().map((r) => r.status)).toEqual(['error', 'ok'])
  })

  it('tempo esgotado sem outro degrau: timeout', async () => {
    chain([step('own')])
    const t = setup()
    t.models.own.doGenerate = ({ abortSignal }) =>
      new Promise((_, reject) => {
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))
      })
    expect(await callModel(fakeDb().client, REQ, { ...t.deps, timeoutMs: 30 })).toEqual({
      ok: false,
      reason: 'timeout',
    })
  })

  it('tempo esgotado: o custo fica desconhecido (nulo), não zero', async () => {
    chain([step('own')])
    const db = fakeDb()
    const t = setup()
    t.models.own.doGenerate = ({ abortSignal }) =>
      new Promise((_, reject) => {
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))
      })
    await callModel(db.client, REQ, { ...t.deps, timeoutMs: 30 })
    expect(db.rows()[0]).toMatchObject({ status: 'error', cost_micros: null })
  })

  // A cota é o teto do dinheiro da plataforma: sem saber o gasto, conta o que foi reservado.
  it.each([
    ['sem passo nenhum', 0],
    ['depois de um passo', 1],
  ])('tempo esgotado na IA incluída (%s): o custo é a reserva', async (_, stepsBefore) => {
    chain([step('included')])
    const db = fakeDb()
    const tools = {
      ler: tool({ inputSchema: jsonSchema({ type: 'object' }), execute: async () => ({}) }),
    }
    const t = setup()
    let calls = 0
    t.models.included.doGenerate = (async ({ abortSignal }: { abortSignal?: AbortSignal }) => {
      if (calls++ < stepsBefore) return toolCall('ler')
      return new Promise((_, reject) => {
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))
      })
    }) as MockLanguageModelV4['doGenerate']

    await callModel(db.client, { ...REQ, tools, maxSteps: 2 }, { ...t.deps, timeoutMs: 100 })

    const reserved = db.of('ai_reserve')[0].p_estimate_micros
    expect(reserved).toBeGreaterThan(0)
    expect(db.rows()[0]).toMatchObject({
      status: 'error',
      error_code: 'timeout',
      cost_micros: reserved,
    })
  })

  it('tempo esgotado depois de uma ferramenta que age: provider_error, sem cair', async () => {
    chain([step('own'), step('included')])
    const tools = {
      marcar: tool({ inputSchema: jsonSchema({ type: 'object' }), execute: async () => ({}) }),
    }
    const t = setup()
    let calls = 0
    t.models.own.doGenerate = (async ({ abortSignal }: { abortSignal?: AbortSignal }) => {
      if (calls++ === 0) return toolCall('marcar')
      return new Promise((_, reject) => {
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))
      })
    }) as unknown as MockLanguageModelV4['doGenerate']

    const result = await callModel(
      fakeDb().client,
      { ...REQ, tools, maxSteps: 3 },
      { ...t.deps, timeoutMs: 100 },
    )

    expect(result).toEqual({ ok: false, reason: 'provider_error' })
    expect(t.used()).toEqual(['own'])
  })

  it('google: 400 "API key not valid" é chave recusada e cai', async () => {
    const google: AiStep = { ...(step('own') as AiStep & { usable: true }), provider: 'google' }
    chain([google, step('included')])
    const t = setup({ own: fail(400, 'API key not valid. Please pass a valid API key.') })
    expect(await callModel(fakeDb().client, REQ, t.deps)).toMatchObject({
      ok: true,
      source: 'included',
    })
  })

  it('400 de conteúdo não cai', async () => {
    chain([step('own'), step('included')])
    const db = fakeDb()
    const t = setup({ own: fail(400, 'conteúdo inválido') })

    expect(await callModel(db.client, REQ, t.deps)).toEqual({
      ok: false,
      reason: 'provider_error',
    })
    expect(t.used()).toEqual(['own'])
    expect(db.rows().map((r) => r.status)).toEqual(['error'])
    expect(db.of('ai_note_fallback')).toEqual([])
  })

  it('todos os degraus falham: provider_error, uma linha de erro por degrau', async () => {
    chain([step('own'), step('included')])
    const db = fakeDb()
    const t = setup({ own: fail(401), included: fail(500) })
    expect(await callModel(db.client, REQ, t.deps)).toEqual({
      ok: false,
      reason: 'provider_error',
    })
    expect(db.rows().map((r) => r.status)).toEqual(['error', 'error'])
  })

  const afterTool = async (readOnlyTools: string[]) => {
    chain([step('own'), step('included')])
    const db = fakeDb()
    const execute = vi.fn(async () => ({ ok: true }))
    const tools = { marcar: tool({ inputSchema: jsonSchema({ type: 'object' }), execute }) }
    const t = setup({ own: seq(() => toolCall('marcar'), fail(500)) })
    const result = await callModel(db.client, { ...REQ, tools, readOnlyTools, maxSteps: 3 }, t.deps)
    expect(execute).toHaveBeenCalledOnce()
    // O passo que aconteceu custou dinheiro e fica na linha de erro.
    expect(db.rows()[0]).toMatchObject({
      source: 'own',
      status: 'error',
      input_tokens: 1000,
      output_tokens: 500,
      cost_micros: 5000,
    })
    return { result, t }
  }

  it('depois de uma ferramenta que age, não cai (não repete a ação)', async () => {
    const { result, t } = await afterTool([])
    expect(result).toEqual({ ok: false, reason: 'provider_error' })
    expect(t.used()).toEqual(['own'])
  })

  it('depois de uma ferramenta só de leitura, cai', async () => {
    const { result } = await afterTool(['marcar'])
    expect(result).toMatchObject({ ok: true, source: 'included' })
  })

  it('o registro nunca leva o texto do sistema, das mensagens, da resposta nem do erro', async () => {
    chain([step('own'), step('included')])
    const db = fakeDb()
    await callModel(db.client, REQ, setup({ own: fail(401, 'SEGREDO-DO-ERRO') }).deps)

    expect(db.rows()).toHaveLength(2)
    const sent = JSON.stringify(db.calls.filter((c) => c.name !== 'ai_price_of'))
    expect(sent).not.toContain('SEGREDO')
    expect(sent).not.toContain('segredo')
    expect(sent).not.toContain(REPLY)
  })
})

describe('avisos', () => {
  const plain = (s: string) => s.replace(/ /g, ' ')
  const mails = (send: ReturnType<typeof setup>['send']) =>
    send.mock.calls.map(([m]) => ({ to: m.to, body: plain(`${m.subject} ${m.text}`) }))

  it('chave própria caiu, primeira do dia: e-mail a cada administrador, com o nome', async () => {
    chain([step('own'), step('included')])
    const db = fakeDb()
    const t = setup({ own: fail(401) })

    await callModel(db.client, REQ, t.deps)

    expect(db.of('ai_note_fallback')).toEqual([
      {
        p_org: ORG,
        p_source: 'own',
        p_reason: expect.stringMatching(/^[a-z_]{1,40}$/),
        p_credential: 'cred-own',
      },
    ])
    await vi.waitFor(() => expect(t.send).toHaveBeenCalledTimes(2))
    expect(mails(t.send).map((m) => m.to)).toEqual(['dona@a.local', 'socio@a.local'])
    expect(mails(t.send)[0].body).toContain('A sua chave de IA Principal falhou')
    expect(mails(t.send)[1].body).toContain('Principal')
  })

  it('não é a primeira do dia: sem e-mail', async () => {
    chain([step('own'), step('included')])
    const db = fakeDb({ firstToday: false })
    const t = setup({ own: fail(401) })
    await callModel(db.client, REQ, t.deps)
    expect(db.of('ai_note_fallback')).toHaveLength(1)
    expect(t.send).not.toHaveBeenCalled()
  })

  it('IA incluída caiu: registra o aviso e não manda e-mail', async () => {
    chain([step('included'), step('own')])
    const db = fakeDb()
    const t = setup({ included: fail(500) })
    await callModel(db.client, REQ, t.deps)
    expect(db.of('ai_note_fallback')).toMatchObject([{ p_org: ORG, p_source: 'included' }])
    expect(t.send).not.toHaveBeenCalled()
  })

  it('80% da cota: e-mail com os valores em US$', async () => {
    chain([step('included')])
    const t = setup()
    await callModel(fakeDb({ alert: 80 }).client, REQ, t.deps)

    await vi.waitFor(() => expect(t.send).toHaveBeenCalledTimes(2))
    for (const { body } of mails(t.send)) {
      expect(body).toContain('80%')
      expect(body).toContain('US$ 16,00')
      expect(body).toContain('US$ 20,00')
    }
  })

  it('falha do e-mail não derruba a chamada', async () => {
    chain([step('included')])
    const t = setup()
    t.send.mockRejectedValue(new Error('correio fora'))
    expect(await callModel(fakeDb({ alert: 80 }).client, REQ, t.deps)).toMatchObject({
      ok: true,
      text: REPLY,
    })
    expect(t.send).toHaveBeenCalled()
  })
})

describe('cada chave só vai ao seu endereço', () => {
  const own: ModelStep = {
    source: 'own',
    provider: 'custom',
    model: 'modelo-own',
    apiKey: 'sk-own-segredo',
    baseUrl: 'https://llm.exemplo.com/v1',
  }
  const included: ModelStep = {
    source: 'included',
    provider: 'openai',
    model: 'modelo-included',
    apiKey: 'sk-included-segredo',
    baseUrl: null,
  }

  function spy() {
    const seen: { host: string; sent: string }[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const request = new Request(input, init)
      seen.push({
        host: new URL(request.url).host,
        sent: `${request.url} ${JSON.stringify([...request.headers])} ${await request.text()}`,
      })
      return Response.json({ error: { message: 'recusada' } }, { status: 401 })
    }
    return { seen, fetchImpl }
  }

  function check(seen: ReturnType<typeof spy>['seen'], order: ModelStep[]) {
    expect(seen.map((r) => r.host)).toEqual(
      order.map((s) => (s.source === 'own' ? 'llm.exemplo.com' : 'api.openai.com')),
    )
    seen.forEach((request, i) => {
      const other = order[i].source === 'own' ? included : own
      expect(request.sent).toContain(order[i].apiKey)
      expect(request.sent).not.toContain(other.apiKey)
    })
  }

  it('providerModel: cada degrau no seu endereço com a sua chave', async () => {
    const { seen, fetchImpl } = spy()
    for (const s of [included, own]) {
      await generateText({
        model: providerModel(s, fetchImpl),
        prompt: 'oi',
        maxRetries: 0,
      }).catch(() => {})
    }
    check(seen, [included, own])
  })

  it.each([[[own, included]], [[included, own]]])(
    'na queda, a chave de um nunca segue para o outro',
    async (order) => {
      chain(order.map((s) => ({ ...s, usable: true, origin: 'default', credentialId: 'c' })))
      const { seen, fetchImpl } = spy()

      await callModel(fakeDb({ firstToday: false }).client, REQ, {
        model: (s) => providerModel(s, fetchImpl),
      })

      check(seen, order)
      // Há dado de paciente: a OpenAI é chamada sem guardar o pedido.
      for (const request of seen.filter((r) => r.host === 'api.openai.com')) {
        expect(request.sent).toContain('"store":false')
      }
    },
  )
})

describe('provedor sem saldo (2.8r)', () => {
  // A Anthropic responde 400 e a OpenAI 429: só a frase distingue.
  const anthropic = fail(400, 'Your credit balance is too low to access the Anthropic API.')
  const openai = fail(429, 'You exceeded your current quota, please check your plan.')

  it.each([anthropic, openai])(
    'a frase vira no_credit e todo degrau sem resposta avisa',
    async (dry) => {
      chain([step('own')])
      const db = fakeDb()
      const t = setup({ own: dry })

      const result = await callModel(db.client, REQ, t.deps)

      expect(result).toEqual({ ok: false, reason: 'provider_error', code: 'no_credit' })
      expect(db.of('ai_note_fallback')).toEqual([
        { p_org: ORG, p_source: 'own', p_reason: 'no_credit', p_credential: 'cred-own' },
      ])
      await vi.waitFor(() => expect(t.send).toHaveBeenCalledTimes(2))
      expect(t.send.mock.calls[0][0].text).toContain('sem saldo')
    },
  )

  it('não é o primeiro aviso do dia: sem e-mail', async () => {
    chain([step('own')])
    const db = fakeDb({ firstToday: false })
    const t = setup({ own: anthropic })
    await callModel(db.client, REQ, t.deps)
    expect(db.of('ai_note_fallback')).toHaveLength(1)
    expect(t.send).not.toHaveBeenCalled()
  })

  it('outro 429 não é falta de saldo: sem code e sem aviso', async () => {
    chain([step('own')])
    const db = fakeDb()
    const t = setup({ own: fail(429, 'rate limit') })
    expect(await callModel(db.client, REQ, t.deps)).toEqual({ ok: false, reason: 'provider_error' })
    expect(db.of('ai_note_fallback')).toEqual([])
  })
})

describe('sem saldo na própria e a incluída bloqueada por cota (2.8r)', () => {
  const dry = fail(400, 'Your credit balance is too low to access the Anthropic API.')

  it.each(['no_allowance', 'budget_exhausted'] as const)(
    '%s depois da própria seca: quem roda na fila ainda espera a recarga',
    async (reserve) => {
      chain([step('own'), step('included')])
      const t = setup({ own: dry })
      const result = await callModel(fakeDb({ reserve }).client, REQ, t.deps)
      expect(result).toEqual({ ok: false, reason: reserve, code: 'no_credit' })
    },
  )
})

describe('IA incluída sem saldo: aviso à plataforma', () => {
  const dry = fail(402, 'sem crédito')

  it('o primeiro do dia da plataforma avisa quem administra, mesmo sem ser o primeiro da clínica', async () => {
    chain([step('included')])
    const db = fakeDb({ firstToday: false, platformFirst: true })
    const t = setup({ included: dry })
    await callModel(db.client, REQ, t.deps)
    await vi.waitFor(() => expect(t.send).toHaveBeenCalledTimes(1))
    expect(t.send.mock.calls[0][0].to).toBe('plataforma@a.local')
    expect(t.send.mock.calls[0][0].text).toContain('IA incluída')
  })

  it('já avisada hoje: ninguém recebe e-mail', async () => {
    chain([step('included')])
    const t = setup({ included: dry })
    await callModel(fakeDb({ firstToday: false }).client, REQ, t.deps)
    expect(t.send).not.toHaveBeenCalled()
  })
})
