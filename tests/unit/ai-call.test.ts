// callModel (2.7): reserva da cota, degraus e registro do uso. Queda e avisos: ai-call-notices.
// Modelo falso (ai/test) e banco falso: nada sai pela internet.
import { APICallError, jsonSchema, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { callModel, type CallRequest, type ModelStep } from '@/lib/ai/call'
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
  /** De onde vem o preço (2.7p): o manual já traz a sua faixa; o do catálogo ganha a do modelo. */
  origin?: 'manual' | 'catalog'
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
            origin: options.origin ?? 'manual',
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

  it('com ferramentas a reserva cobre todos os passos do turno', async () => {
    chain([step('included')])
    const db = fakeDb()
    const tools = { ver: tool({ inputSchema: jsonSchema({ type: 'object' }) }) }

    await callModel(db.client, { ...REQ, tools, maxSteps: 3 }, setup().deps)

    // Três vezes a saída de um passo (5.120), mais a entrada.
    expect(db.of('ai_reserve')[0].p_estimate_micros).toBeGreaterThanOrEqual(3 * 5120)
  })

  it.each([[['own', 'included']], [['included', 'own']]] as const)(
    'cada degrau chega ao modelo com o seu endereço e a sua chave: %j',
    async (order) => {
      const own = (source: Source) => ({
        ...(step(source) as Extract<AiStep, { usable: true }>),
        baseUrl: `https://${source}.exemplo.test/v1`,
        apiKey: `chave-${source}`,
      })
      chain(order.map(own))
      // O primeiro cai por conta, e o segundo responde.
      const t = setup({
        [order[0]]: () => {
          throw new APICallError({
            message: 'recusada',
            url: 'https://exemplo.test',
            requestBodyValues: {},
            statusCode: 401,
          })
        },
      })

      await callModel(fakeDb().client, REQ, t.deps)

      expect(t.model.mock.calls.map(([s]) => [s.baseUrl, s.apiKey])).toEqual(
        order.map((source) => [`https://${source}.exemplo.test/v1`, `chave-${source}`]),
      )
    },
  )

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

describe('faixa longa do catálogo', () => {
  it.each([
    ['catalog', 1_503_750],
    ['manual', 752_500],
  ] as const)('preço de origem %s num modelo com faixa longa', async (origin, cost) => {
    chain([{ ...step('own'), model: 'gpt-6-luna' } as AiStep])
    const db = fakeDb({ origin })
    const model = mock(() => ({ ...reply(), usage: usage(300_000, 500) }))
    await callModel(db.client, REQ, { model: () => model })
    expect(db.rows()[0]).toMatchObject({ cost_micros: cost })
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

describe('pedido sem instrução de sistema', () => {
  // A API da Anthropic recusa (400) bloco de sistema com texto vazio.
  it('system vazio não vira mensagem de sistema no provedor', async () => {
    chain([step('included')])
    const t = setup()
    await callModel(fakeDb().client, { ...REQ, system: '' }, t.deps)
    const [sent] = t.models.included.doGenerateCalls
    expect(sent.prompt.map((m) => m.role)).toEqual(['user'])
  })
})
