// SÓ SERVIDOR. Toda chamada de modelo passa por aqui: degraus, reserva da cota, queda por falha de
// conta, registro do uso e avisos. Nada do pedido, da resposta, do erro ou da chave é gravado.
// O worker usa este arquivo: nada de next/* aqui nem no que ele importa.
import 'server-only'
import { identificarConteudoBloqueado } from './conteudo-bloqueado'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import {
  APICallError,
  generateText,
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from 'ai'
import type { sendEmail } from '@/lib/email/send'
import { createPublicFetch } from '@/lib/net/public-fetch'
import { logError } from '@/lib/observability/log-error'
import { provedorSemSaldo } from '@/lib/queue/espera-de-saldo'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { AiProvider } from './catalog'
import { withLongTier } from './catalog-sync/long-tier'
import type { AiSource } from './choice'
import { fakeModel, isFakeTransport } from './fake-model'
import { notifyBudget, notifyFallback, notifyNoCredit, notifyPlatformDry } from './notify'
import type { AiPoint } from './points'
import { costMicros, estimateMicros, type ModelPrice, type StepUsage } from './pricing'
import { resolveAiChain, type AiResolution, type AiStep } from './resolve'
import { ownHosts } from './test-key'

export const CALL_TIMEOUT_MS = 60_000
/** Há dado de paciente: a OpenAI não guarda o pedido (os outros provedores ignoram a opção). */
export const NO_STORE = { openai: { store: false } }
const MAX_OUTPUT_TOKENS = 1024

export type ModelStep = {
  source: AiSource
  provider: AiProvider
  model: string
  apiKey: string
  baseUrl: string | null
}
export type ModelTarget = Omit<ModelStep, 'source'>

export type CallRequest = {
  /** Vem da sessão ou da linha do job, nunca de texto recebido. */
  organizationId: string
  point: AiPoint
  purpose: 'turn' | 'preview' | 'classify' | 'summarize' | 'test' | 'kb_index' | 'kb_search'
  system: string
  messages: ModelMessage[]
  tools?: ToolSet
  /** Toda ferramenta fora desta lista conta como gravação: depois dela não há queda. */
  readOnlyTools?: string[]
  maxSteps?: number
  maxOutputTokens?: number
  /** Perguntado depois de cada passo: verdadeiro encerra sem chamar o modelo de novo. */
  /** `made`: quantas ferramentas o modelo pediu no passo que acabou. */
  stopWhen?: (made?: number) => boolean
  /** Teto de custo do pedido: ao alcançar, não há passo seguinte (sem preço não há como contar). */
  costBudgetMicros?: number
  /** Teto de tokens (entrada + saída) do pedido: ao alcançar, não há passo seguinte. */
  tokenBudget?: number
  /** `agentId` também escolhe o modelo da versão publicada do agente (credencial da própria clínica). */
  refs?: { agentId?: string; conversationId?: string; turnId?: string }
}

export type CallDeps = {
  model?: (step: ModelStep) => LanguageModel
  sendEmail?: typeof sendEmail
  timeoutMs?: number
}

export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'no_credit'
  | 'model_not_found'
  | 'rate_limited'
  | 'server_error'
  | 'network'
  | 'timeout'
  | 'invalid_key'
  | 'bad_request'
  | 'unknown'
  | 'key_unreadable'
  | 'content_blocked'

type FailReason =
  | Extract<AiResolution, { ok: false }>['reason']
  | 'own_key_disabled'
  | 'key_unreadable'
  | 'budget_exhausted'
  | 'no_allowance'
  | 'provider_error'
  | 'timeout'
  | 'content_blocked'

export type CallResult =
  | {
      ok: true
      text: string
      source: AiSource
      usage: StepUsage & { costMicros: number | null }
      fellBackFrom: { source: AiSource; reason: ErrorCode }[]
      /** Passos cobrados pelo provedor, somadas as tentativas. */
      steps?: number
    }
  | { ok: false; reason: FailReason; code?: 'no_credit' }

// Falhas da conta ou do provedor: vale tentar a outra fonte. Erro do conteúdo não.
const FALLS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'unauthorized',
  'forbidden',
  'no_credit',
  'model_not_found',
  'rate_limited',
  'server_error',
  'network',
  'timeout',
  'invalid_key',
])

const BY_STATUS: Record<number, ErrorCode> = {
  401: 'unauthorized',
  402: 'no_credit',
  403: 'forbidden',
  404: 'model_not_found',
  408: 'timeout',
  429: 'rate_limited',
}

export function errorCode(error: unknown, signal: AbortSignal, provider: AiProvider): ErrorCode {
  if (signal.aborted) return 'timeout'
  // O provedor recusou o conteúdo (segurança): outra fonte recusaria igual; vai a uma pessoa.
  if (identificarConteudoBloqueado(error)) return 'content_blocked'
  if (!APICallError.isInstance(error)) return 'unknown'
  const status = error.statusCode
  if (status === undefined) return 'network'
  // O Google responde 400 à chave errada.
  const text = `${error.message} ${error.responseBody ?? ''}`
  if (provider === 'google' && status === 400 && /API key not valid|API_KEY_INVALID/.test(text)) {
    return 'invalid_key'
  }
  // Sem crédito: a Anthropic responde 400 e a OpenAI 429, só a frase distingue.
  if (provedorSemSaldo(text)) return 'no_credit'
  if (status >= 500) return 'server_error'
  return BY_STATUS[status] ?? (status >= 400 ? 'bad_request' : 'unknown')
}

// Endereço da própria chave: só destino público; o da instalação nunca é um provedor.
function customFetch(timeoutMs: number): typeof fetch {
  const publicFetch = createPublicFetch({ blockedHosts: ownHosts(), timeoutMs })
  return async (input, init) => {
    try {
      return await publicFetch(input, init)
    } catch (cause) {
      if (init?.signal?.aborted) throw cause
      // A forma que o AI SDK reconhece como falha de rede (e não como erro qualquer).
      throw new TypeError('fetch failed', { cause })
    }
  }
}

/** O endereço vai explícito: o SDK não pode trocá-lo por variável de ambiente (*_BASE_URL). */
export function providerModel(
  step: ModelTarget,
  fetchImpl?: typeof fetch,
  timeoutMs = CALL_TIMEOUT_MS,
): LanguageModel {
  const { provider, model, apiKey } = step
  const base = fetchImpl ?? (provider === 'custom' ? customFetch(timeoutMs) : fetch)
  // Um redirecionamento levaria a chave a outro host.
  const safeFetch: typeof fetch = (input, init) => base(input, { ...init, redirect: 'error' })
  const options = { apiKey, fetch: safeFetch }
  const compatible = (baseURL: string) =>
    createOpenAICompatible({ ...options, name: provider, baseURL })(model)
  switch (provider) {
    case 'openai':
      return createOpenAI({ ...options, baseURL: 'https://api.openai.com/v1' })(model)
    case 'anthropic':
      return createAnthropic({ ...options, baseURL: 'https://api.anthropic.com/v1' })(model)
    case 'google': {
      const baseURL = 'https://generativelanguage.googleapis.com/v1beta'
      return createGoogle({ ...options, baseURL })(model)
    }
    case 'openrouter':
      return compatible('https://openrouter.ai/api/v1')
    case 'deepseek':
      return compatible('https://api.deepseek.com')
    case 'custom':
      return compatible(step.baseUrl ?? '')
  }
}

export function defaultModels(timeoutMs: number): (step: ModelTarget) => LanguageModel {
  if (isFakeTransport()) return fakeModel
  return (step) => providerModel(step, undefined, timeoutMs)
}

/** Marca "já agiu" antes de executar: se falhar no meio, a ação pode ter acontecido. */
function watchWrites(tools: ToolSet, readOnly: string[], onWrite: () => void): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const { execute } = tool
      if (!execute || readOnly.includes(name)) return [name, tool]
      const watched: typeof execute = (input, options) => {
        onWrite()
        return execute(input, options)
      }
      return [name, { ...tool, execute: watched }]
    }),
  )
}

/** O que uma tentativa devolve ao laço dos degraus: o valor, ou o erro cru e o que já foi cobrado. */
export type Attempt<T> =
  | { ok: true; value: T; steps: StepUsage[] }
  | { ok: false; error: unknown; steps: StepUsage[]; acted: boolean }

async function attempt(
  req: CallRequest,
  model: () => LanguageModel,
  signal: AbortSignal,
  price: ModelPrice | null,
): Promise<Attempt<string>> {
  // Passo a passo: o que o provedor já cobrou fica registrado mesmo se o seguinte falhar.
  const steps: StepUsage[] = []
  let acted = false
  const onWrite = () => {
    acted = true
  }
  try {
    const result = await generateText({
      model: model(),
      // Vazio não vira bloco de sistema: a API da Anthropic recusa texto vazio.
      instructions: req.system || undefined,
      messages: req.messages,
      tools: req.tools && watchWrites(req.tools, req.readOnlyTools ?? [], onWrite),
      stopWhen: [
        isStepCount(maxStepsOf(req)),
        ({ steps: done }) =>
          req.stopWhen?.(done.at(-1)?.toolCalls.length) === true ||
          (req.costBudgetMicros !== undefined &&
            price !== null &&
            costMicros(price, steps) >= req.costBudgetMicros) ||
          (req.tokenBudget !== undefined && tokensOf(steps) >= req.tokenBudget),
      ],
      maxOutputTokens: req.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      // A queda é nossa.
      maxRetries: 0,
      abortSignal: signal,
      providerOptions: NO_STORE,
      onLanguageModelCallEnd: ({ usage }) => {
        steps.push({
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
          cachedTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
        })
      },
    })
    return { ok: true, value: result.text, steps }
  } catch (error) {
    return { ok: false, error, steps, acted }
  }
}

const tokensOf = (steps: StepUsage[]) =>
  steps.reduce((total, step) => total + step.inputTokens + step.outputTokens, 0)

const sum = (steps: StepUsage[]): StepUsage =>
  steps.reduce(
    (a, b) => ({
      inputTokens: a.inputTokens + b.inputTokens,
      outputTokens: a.outputTokens + b.outputTokens,
      cachedTokens: a.cachedTokens + b.cachedTokens,
    }),
    { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
  )

async function priceOf(db: AppSupabaseClient, step: ModelTarget): Promise<ModelPrice | null> {
  const { data, error } = await db.rpc('ai_price_of', {
    p_provider: step.provider,
    p_model: step.model,
  })
  if (error) throw new Error(`ai_price_of falhou: ${error.code}`)
  const row = data[0]
  if (!row) return null
  const price: ModelPrice = {
    input: row.input_micros_per_mtok,
    output: row.output_micros_per_mtok,
    cached: row.cached_input_micros_per_mtok,
    longThreshold: row.long_threshold_tokens,
    longInput: row.long_input_micros_per_mtok,
    longOutput: row.long_output_micros_per_mtok,
    longCached: row.long_cached_input_micros_per_mtok,
  }
  // O catálogo só publica a tarifa base; a linha manual já traz a faixa longa, se houver.
  return row.origin === 'catalog' ? withLongTier(step.model, price) : price
}

const maxStepsOf = (req: CallRequest) => req.maxSteps ?? (req.tools ? 5 : 1)

async function reserve(db: AppSupabaseClient, orgId: string, estimate: number) {
  const { data, error } = await db.rpc('ai_reserve', {
    p_org: orgId,
    p_estimate_micros: estimate,
  })
  if (error) throw new Error(`ai_reserve falhou: ${error.code}`)
  const row = data[0]
  if (row?.outcome === 'ok') return { ok: true as const, id: row.reservation_id }
  const outcome: 'no_allowance' | 'budget_exhausted' =
    row?.outcome === 'no_allowance' ? 'no_allowance' : 'budget_exhausted'
  return { ok: false as const, outcome }
}

type Row = {
  status: 'ok' | 'error' | 'blocked'
  error_code?: ErrorCode | 'not_priced' | 'no_allowance' | 'budget_exhausted'
  input_tokens?: number
  output_tokens?: number
  cached_tokens?: number
  cost_micros?: number | null
  latency_ms?: number
}

type Failure = { source: AiSource; reason: ErrorCode; credentialId: string | null }

/** O que o laço dos degraus precisa saber do pedido, seja conversa ou embedding. */
export type MeteredRequest = Pick<CallRequest, 'organizationId' | 'point' | 'purpose' | 'refs'> & {
  /** Tamanho do pedido em caracteres, para a reserva. */
  chars: number
  maxOutputTokens: number
  maxSteps: number
}

export type MeteredResult<T> =
  | {
      ok: true
      value: T
      source: AiSource
      usage: StepUsage & { costMicros: number | null }
      fellBackFrom: { source: AiSource; reason: ErrorCode }[]
    }
  /** `code`: o provedor está sem saldo — quem roda na fila espera a recarga. */
  | { ok: false; reason: FailReason; code?: 'no_credit' }

/**
 * O laço dos degraus com reserva, registro e queda. `run` faz a chamada de verdade (conversa ou
 * embedding); `prepare` deixa quem chama trocar ou tirar degraus (a família do embedding é fixa).
 */
export async function callMetered<T>(
  db: AppSupabaseClient,
  req: MeteredRequest,
  deps: Pick<CallDeps, 'sendEmail' | 'timeoutMs'>,
  run: (step: ModelStep, signal: AbortSignal, price: ModelPrice | null) => Promise<Attempt<T>>,
  prepare: (steps: AiStep[]) => AiStep[] = (steps) => steps,
): Promise<MeteredResult<T>> {
  const orgId = req.organizationId
  const chain = await resolveAiChain(db, orgId, req.point, process.env, req.refs?.agentId)
  if (!chain.ok) return chain
  const steps = prepare(chain.steps)
  if (!steps.length) return { ok: false, reason: 'not_configured' }

  const timeoutMs = deps.timeoutMs ?? CALL_TIMEOUT_MS
  const failed: Failure[] = []
  let reason: FailReason | null = null
  let offReason: Extract<AiStep, { usable: false }>['reason'] | null = null

  // Grava o uso. Falha aqui não derruba a resposta que o modelo já deu.
  async function settle(step: AiStep, reservationId: string | null, row: Row) {
    const last = failed.at(-1)
    const { data, error } = await db.rpc('ai_settle', {
      p_org: orgId,
      p_reservation: reservationId,
      p_usage: {
        ...row,
        point: req.point,
        purpose: req.purpose,
        source: step.source,
        provider: step.usable ? step.provider : null,
        model: step.usable ? step.model : null,
        agent_id: req.refs?.agentId ?? null,
        conversation_id: req.refs?.conversationId ?? null,
        turn_id: req.refs?.turnId ?? null,
        fallback_from: last?.source ?? null,
        fallback_reason: last?.reason ?? null,
      },
    })
    if (error) return logError(new Error(`ai_settle falhou: ${error.code}`), { orgId })
    // A função devolve jsonb: o gerador só sabe que é Json.
    const settled = data as {
      alert: 80 | 100 | null
      used_micros: number
      allowance_usd_cents: number
    }
    if (!settled.alert) return
    const alert = {
      percent: settled.alert,
      usedMicros: settled.used_micros,
      allowanceCents: settled.allowance_usd_cents,
    }
    await notifyBudget(db, orgId, alert, deps.sendEmail)
  }

  async function note(failure: Failure) {
    const { data, error } = await db.rpc('ai_note_fallback', {
      p_org: orgId,
      p_source: failure.source,
      p_reason: failure.reason,
      p_credential: failure.credentialId,
    })
    if (error) {
      logError(new Error(`ai_note_fallback falhou: ${error.code}`), { orgId })
      return null
    }
    return data as {
      platform_first?: boolean
      first_today: boolean
      label: string | null
      used_micros: number
      allowance_usd_cents: number | null
    }
  }

  // Só depois de outra fonte responder: é quando a queda aconteceu de fato.
  async function noteFallbacks(answered: AiSource) {
    for (const failure of failed) {
      const noted = await note(failure)
      if (noted?.platform_first) await notifyPlatformDry(db, deps.sendEmail)
      if (failure.source !== 'own' || answered !== 'included' || !noted?.first_today) continue
      const left = (noted.allowance_usd_cents ?? 0) * 10_000 - noted.used_micros
      const fall = { name: noted.label, reason: failure.reason, leftMicros: Math.max(0, left) }
      await notifyFallback(db, orgId, fall, deps.sendEmail)
    }
  }

  for (const step of steps) {
    if (!step.usable) {
      offReason = step.reason
      if (step.reason === 'key_unreadable') {
        await settle(step, null, { status: 'error', error_code: 'key_unreadable' })
        failed.push({ source: step.source, reason: 'key_unreadable', credentialId: null })
      }
      continue
    }

    const price = await priceOf(db, step)
    let reservationId: string | null = null
    let reserved: number | null = null
    if (step.source === 'included') {
      // A cota é em dinheiro: sem preço não há como contar.
      if (!price) {
        await settle(step, null, { status: 'blocked', error_code: 'not_priced' })
        continue
      }
      // shortcut: a entrada conta só o texto do pedido; anexo em base64 ou resultado grande de
      // ferramenta pede outra conta.
      // Cada passo com ferramenta é outra chamada cobrada: a reserva cobre todos.
      const estimate = req.maxSteps * estimateMicros(price, req.chars, req.maxOutputTokens)
      const reservation = await reserve(db, orgId, estimate)
      if (!reservation.ok) {
        reason = reservation.outcome
        await settle(step, null, { status: 'blocked', error_code: reservation.outcome })
        continue
      }
      reservationId = reservation.id
      reserved = estimate
    }

    const started = Date.now()
    const signal = AbortSignal.timeout(timeoutMs)
    const done = await run(step, signal, price)
    // Só vale quando falhou.
    const code: ErrorCode = done.ok ? 'unknown' : errorCode(done.error, signal, step.provider)
    const usage = sum(done.steps)
    // Tempo esgotado: o provedor pode ter cobrado o passo sem resposta. Na IA incluída a cota é o
    // teto do dinheiro da plataforma, então conta a reserva (pior caso); na chave própria, sem
    // nenhum passo, o custo fica nulo (desconhecido), não zero.
    const timedOut = code === 'timeout'
    const known =
      price && !(timedOut && done.steps.length === 0) ? costMicros(price, done.steps) : null
    const cost = timedOut && reserved !== null ? Math.max(reserved, known ?? 0) : known
    await settle(step, reservationId, {
      ...(done.ok ? { status: 'ok' } : { status: 'error', error_code: code }),
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cached_tokens: usage.cachedTokens,
      cost_micros: cost,
      latency_ms: Date.now() - started,
    })

    if (done.ok) {
      await noteFallbacks(step.source)
      return {
        ok: true,
        value: done.value,
        source: step.source,
        usage: { ...usage, costMicros: cost },
        fellBackFrom: failed.map(({ source, reason }) => ({ source, reason })),
      }
    }
    // Depois de uma ação, quem chama tem de saber que houve falha com efeito, não só demora.
    const acted = !done.ok && done.acted
    reason =
      code === 'content_blocked'
        ? 'content_blocked'
        : code === 'timeout' && !acted
          ? 'timeout'
          : 'provider_error'
    if (acted || !FALLS.has(code)) break
    failed.push({ source: step.source, reason: code, credentialId: step.credentialId })
  }

  // Ninguém respondeu e há conta sem saldo: avisa (um por dia e fonte, apaga quando voltar).
  const dry = failed.filter((f) => f.reason === 'no_credit')
  for (const failure of dry) {
    const noted = await note(failure)
    if (noted?.platform_first) await notifyPlatformDry(db, deps.sendEmail)
    if (!noted?.first_today) continue
    await notifyNoCredit(db, orgId, { source: failure.source, name: noted.label }, deps.sendEmail)
  }
  // O degrau incluído barrado pela cota depois não muda o motivo: a recarga resolve.
  const waits = ['provider_error', 'no_allowance', 'budget_exhausted'] as const
  const waiting = waits.find((r) => r === reason)
  if (waiting && failed.at(-1)?.reason === 'no_credit') {
    return { ok: false, reason: waiting, code: 'no_credit' }
  }

  const off = offReason === 'not_validated' ? null : offReason
  return { ok: false, reason: reason ?? off ?? 'not_configured' }
}

export async function callModel(
  db: AppSupabaseClient,
  req: CallRequest,
  deps: CallDeps = {},
): Promise<CallResult> {
  const timeoutMs = deps.timeoutMs ?? CALL_TIMEOUT_MS
  const makeModel = deps.model ?? defaultModels(timeoutMs)
  let steps = 0
  const result = await callMetered(
    db,
    {
      organizationId: req.organizationId,
      point: req.point,
      purpose: req.purpose,
      refs: req.refs,
      chars: req.system.length + JSON.stringify(req.messages).length,
      maxOutputTokens: req.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      maxSteps: maxStepsOf(req),
    },
    { ...deps, timeoutMs },
    async (step, signal, price) => {
      const done = await attempt(req, () => makeModel(step), signal, price)
      steps += done.steps.length
      return done
    },
  )
  if (!result.ok) return result
  const { value, ...rest } = result
  return { ...rest, text: value, steps }
}
