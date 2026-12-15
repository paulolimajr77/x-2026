// SÓ SERVIDOR. Embedding de textos pela escada da clínica, com a reserva e o registro da 2.7
// (callMetered). Porte de lib/ai/embed.ts do Deskcomm (c2b741e570): mesmas conferências (dimensão,
// ordem, lote vazio), o provedor pelo pacote `ai` e a escada daqui.
import 'server-only'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { embedMany, type EmbeddingModel } from 'ai'
import { callMetered, CALL_TIMEOUT_MS, type Attempt, type CallDeps, type ModelStep } from './call'
import { fakeEmbeddingModel, isFakeTransport } from './fake-model'
import type { StepUsage } from './pricing'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODELS,
  stepsOfFamily,
  type EmbeddingFamily,
} from '@/lib/knowledge/embedding-key'

/** `failed`: provedor ou rede (vale tentar de novo). `invalid`: resposta fora do contrato (não adianta). */
export type EmbedFailure = 'no_key' | 'module_off' | 'budget' | 'failed' | 'invalid' | 'no_credit'
export type EmbedResult =
  { ok: true; embeddings: number[][]; model: string } | { ok: false; reason: EmbedFailure }

export type EmbedDeps = Pick<CallDeps, 'sendEmail' | 'timeoutMs'> & {
  embedModel?: (step: { provider: string; model: string; apiKey: string }) => EmbeddingModel
}

type Purpose = 'kb_index' | 'kb_search'

function providerEmbedding(step: ModelStep): EmbeddingModel {
  // Um redirecionamento levaria a chave a outro host.
  const safeFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' })
  const options = { apiKey: step.apiKey, fetch: safeFetch }
  return step.provider === 'google'
    ? createGoogle({
        ...options,
        baseURL: 'https://generativelanguage.googleapis.com/v1beta',
      }).embeddingModel(step.model)
    : createOpenAI({ ...options, baseURL: 'https://api.openai.com/v1' }).embeddingModel(step.model)
}

const defaultEmbedModel = (step: ModelStep): EmbeddingModel =>
  isFakeTransport() ? fakeEmbeddingModel(step) : providerEmbedding(step)

const FAILURES: Record<string, EmbedFailure> = {
  module_off: 'module_off',
  budget_exhausted: 'budget',
  no_allowance: 'budget',
  timeout: 'failed',
  provider_error: 'failed',
}

export async function embedTexts(
  db: AppSupabaseClient,
  req: { organizationId: string; family: EmbeddingFamily; texts: string[]; purpose: Purpose },
  deps: EmbedDeps = {},
): Promise<EmbedResult> {
  const model = EMBEDDING_MODELS[req.family]
  if (req.texts.length === 0) return { ok: true, embeddings: [], model }
  const makeModel = deps.embedModel ?? defaultEmbedModel
  const taskType = req.purpose === 'kb_index' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY'

  let contractBroken = false
  const run = async (step: ModelStep, signal: AbortSignal): Promise<Attempt<number[][]>> => {
    contractBroken = false // vale o último degrau tentado, não um anterior
    const steps: StepUsage[] = []
    try {
      const result = await embedMany({
        model: makeModel(step),
        values: req.texts,
        dimensions: EMBEDDING_DIMENSIONS,
        maxRetries: 0,
        abortSignal: signal,
        providerOptions: { google: { taskType } },
      })
      steps.push({ inputTokens: result.usage.tokens, outputTokens: 0, cachedTokens: 0 })
      const wrong =
        result.embeddings.length !== req.texts.length ||
        result.embeddings.some((vector) => vector.length !== EMBEDDING_DIMENSIONS)
      // O custo já foi cobrado: vai no registro mesmo com a resposta recusada.
      if (wrong) {
        contractBroken = true
        return { ok: false, error: new Error('embedding fora do contrato'), steps, acted: false }
      }
      return { ok: true, value: result.embeddings, steps }
    } catch (error) {
      return { ok: false, error, steps, acted: false }
    }
  }

  const result = await callMetered(
    db,
    {
      organizationId: req.organizationId,
      point: req.purpose,
      purpose: req.purpose,
      chars: req.texts.reduce((n, text) => n + text.length, 0),
      maxOutputTokens: 0,
      maxSteps: 1,
    },
    { sendEmail: deps.sendEmail, timeoutMs: deps.timeoutMs ?? CALL_TIMEOUT_MS },
    run,
    (steps) => stepsOfFamily(steps, req.family),
  )
  if (result.ok) return { ok: true, embeddings: result.value, model }
  if (contractBroken) return { ok: false, reason: 'invalid' }
  if (result.code === 'no_credit') return { ok: false, reason: 'no_credit' }
  return { ok: false, reason: FAILURES[result.reason] ?? 'no_key' }
}

export async function embedText(
  db: AppSupabaseClient,
  req: { organizationId: string; family: EmbeddingFamily; text: string; purpose: Purpose },
  deps: EmbedDeps = {},
): Promise<{ ok: true; embedding: number[]; model: string } | { ok: false; reason: EmbedFailure }> {
  const result = await embedTexts(
    db,
    {
      organizationId: req.organizationId,
      family: req.family,
      texts: [req.text],
      purpose: req.purpose,
    },
    deps,
  )
  const embedding = result.ok ? result.embeddings[0] : undefined
  if (!result.ok) return result
  return embedding ? { ok: true, embedding, model: result.model } : { ok: false, reason: 'failed' }
}
