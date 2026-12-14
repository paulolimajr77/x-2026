// callModel (2.7): reserva da cota, degraus, queda por falha de conta, registro do uso e avisos.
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
const off = (reason: 'own_key_disabled' | 'not_validated' | 'key_unreadable'): AiStep => ({
  usable: false,
  source: 'own',
  reason,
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
        }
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

describe('uma chamada que dá certo', () => {
  it('IA incluída: reserva antes do modelo e acerta com a reserva', async () => {
    chain([step('included')])
    const db = fakeDb()
    const t = setup()

    const result = await callModel(db.client, REQ, t.deps)

    expect(result).toMatchObject({
      ok: true,
      text: REPLY,
      source: 'included',
      usage: { inputTokens: 1000, outputTokens: 500, cachedTokens: 0, costMicros: 5000 },
    })
    expect(vi.mocked(resolveAiChain).mock.calls[0].slice(0, 3)).toEqual([
      db.client,
      ORG,
      'agent_turn',
    ])
    expect(events.indexOf('ai_reserve')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('ai_reserve')).toBeLessThan(events.indexOf('modelo'))
    const [reserve] = db.of('ai_reserve')
    expect(reserve.p_org).toBe(ORG)
    // 1024 de saída (padrão) a US$ 5/1M mais um pouco de entrada.
    expect(reserve.p_estimate_micros).toBeGreaterThanOrEqual(5120)
    expect(reserve.p_estimate_micros).toBeLessThan(10_000)
    expect(db.of('ai_settle')).toHaveLength(1)
    expect(db.of('ai_settle')[0]).toMatchObject({ p_org: ORG, p_reservation: 'reserva-1' })
    expect(db.rows()[0]).toMatchObject({
      point: 'agent_turn',
      purpose: 'turn',
      source: 'included',
      provider: 'openai',
      model: 'modelo-included',
      input_tokens: 1000,
      output_tokens: 500,
      cached_tokens: 0,
      cost_micros: 5000,
      status: 'ok',
    })
    expect(db.rows()[0].latency_ms).toEqual(expect.any(Number))
    expect(db.of('ai_note_fallback')).toEqual([])
    expect(t.send).not.toHaveBeenCalled()
  })

  it('chave própria: sem reserva; as referências vão na linha', async () => {
    chain([step('own')])
    const db = fakeDb()

    const result = await callModel(
      db.client,
      { ...REQ, refs: { agentId: 'ag', conversationId: 'co', turnId: 'tu' } },
      setup().deps,
    )

    expect(result).toMatchObject({ ok: true, source: 'own' })
    expect(db.of('ai_reserve')).toEqual([])
    expect(db.of('ai_settle')[0].p_reservation).toBeNull()
    expect(db.rows()[0]).toMatchObject({ agent_id: 'ag', conversation_id: 'co', turn_id: 'tu' })
  })

  it.each([[['own', 'included']], [['included', 'own']]] as const)(
    'começa pelo primeiro degrau recebido: %j',
    async (order) => {
      chain(order.map(step))
      const t = setup()
      await callModel(fakeDb().client, REQ, t.deps)
      expect(t.used()).toEqual([order[0]])
    },
  )

  it('vários passos: uma linha com a soma dos tokens e do custo', async () => {
    chain([step('own')])
    const db = fakeDb()
    const execute = vi.fn(async () => ({ ok: true }))
    const tools = { ver: tool({ inputSchema: jsonSchema({ type: 'object' }), execute }) }

    const result = await callModel(
      db.client,
      { ...REQ, tools, maxSteps: 3 },
      setup({ own: seq(() => toolCall('ver'), reply) }).deps,
    )

    expect(execute).toHaveBeenCalledOnce()
    expect(result).toMatchObject({
      ok: true,
      text: REPLY,
      usage: { inputTokens: 2000, outputTokens: 1000, costMicros: 10_000 },
    })
    expect(db.rows()).toHaveLength(1)
    expect(db.rows()[0]).toMatchObject({ input_tokens: 2000, cost_micros: 10_000 })
  })

  it.each(['org_inactive', 'module_off', 'not_configured'] as const)(
    'sem degraus (%s): devolve o motivo e não chama nada',
    async (reason) => {
      vi.mocked(resolveAiChain).mockResolvedValue({ ok: false, reason })
      const db = fakeDb()
      const t = setup()
      expect(await callModel(db.client, REQ, t.deps)).toEqual({ ok: false, reason })
      expect(t.model).not.toHaveBeenCalled()
      expect(db.calls).toEqual([])
    },
  )
})

describe('cota e preço', () => {
  it.each(['budget_exhausted', 'no_allowance'] as const)(
    '%s sem outro degrau: linha blocked, sem chamar o modelo',
    async (reserve) => {
      chain([step('included')])
      const db = fakeDb({ reserve })
      const t = setup()

      expect(await callModel(db.client, REQ, t.deps)).toEqual({ ok: false, reason: reserve })

      expect(t.calledIncluded()).toBe(0)
      expect(db.rows()).toHaveLength(1)
      expect(db.rows()[0]).toMatchObject({
        source: 'included',
        status: 'blocked',
        error_code: reserve,
      })
      expect(db.of('ai_settle')[0].p_reservation).toBeNull()
    },
  )

  it.each(['budget_exhausted', 'no_allowance'] as const)(
    '%s: passa à chave própria, sem aviso de queda',
    async (reserve) => {
      chain([step('included'), step('own')])
      const db = fakeDb({ reserve })
      const t = setup()

      expect(await callModel(db.client, REQ, t.deps)).toMatchObject({ ok: true, source: 'own' })

      expect(t.calledIncluded()).toBe(0)
      expect(db.rows().map((r) => r.status)).toEqual(['blocked', 'ok'])
      expect(db.of('ai_note_fallback')).toEqual([])
    },
  )

  it('IA incluída sem preço: blocked not_priced, não chama e segue', async () => {
    chain([step('included'), step('own')])
    const db = fakeDb({ unpriced: ['modelo-included'] })
    const t = setup()

    expect(await callModel(db.client, REQ, t.deps)).toMatchObject({ ok: true, source: 'own' })

    expect(t.calledIncluded()).toBe(0)
    expect(db.rows()[0]).toMatchObject({
      source: 'included',
      status: 'blocked',
      error_code: 'not_priced',
    })
  })

  it('IA incluída sem preço e mais nada: não responde', async () => {
    chain([step('included')])
    const t = setup()
    const db = fakeDb({ unpriced: ['modelo-included'] })
    expect(await callModel(db.client, REQ, t.deps)).toMatchObject({ ok: false })
    expect(t.calledIncluded()).toBe(0)
  })

  it('chave própria sem preço: chama e grava custo nulo', async () => {
    chain([step('own')])
    const db = fakeDb({ unpriced: ['modelo-own'] })
    const t = setup()

    const result = await callModel(db.client, REQ, t.deps)

    expect(result).toMatchObject({ ok: true, usage: { costMicros: null } })
    expect(t.calledOwn()).toBe(1)
    expect(db.rows()[0]).toMatchObject({ status: 'ok', cost_micros: null })
  })
})

describe('chave própria fora de uso', () => {
  it('ilegível: linha de erro e segue', async () => {
    chain([off('key_unreadable'), step('included')])
    const db = fakeDb()
    expect(await callModel(db.client, REQ, setup().deps)).toMatchObject({
      ok: true,
      source: 'included',
    })
    expect(db.rows().map((r) => [r.source, r.status])).toEqual([
      ['own', 'error'],
      ['included', 'ok'],
    ])
  })

  it.each(['own_key_disabled', 'not_validated'] as const)('%s: pula sem linha', async (reason) => {
    chain([off(reason), step('included')])
    const db = fakeDb()
    expect(await callModel(db.client, REQ, setup().deps)).toMatchObject({ ok: true })
    expect(db.rows().map((r) => r.source)).toEqual(['included'])
  })

  it.each(['own_key_disabled', 'key_unreadable'] as const)(
    '%s sem outro degrau: devolve o motivo',
    async (reason) => {
      chain([off(reason)])
      expect(await callModel(fakeDb().client, REQ, setup().deps)).toEqual({ ok: false, reason })
    },
  )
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
    },
  )
})
