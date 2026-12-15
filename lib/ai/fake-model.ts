// SÓ PARA TESTES (AI_TRANSPORT=fake): modelo que responde sem sair pela internet.
import 'server-only'
import { APICallError } from 'ai'
import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test'

/** Em produção só com a flag explícita (molde do testProviderKey). */
export function isFakeTransport(): boolean {
  if (process.env.AI_TRANSPORT !== 'fake') return false
  if (process.env.NODE_ENV === 'production' && process.env.AI_ALLOW_FAKE_IN_PRODUCTION !== '1') {
    throw new Error('AI_TRANSPORT=fake não é permitido em produção')
  }
  return true
}

/** A chave com "-401" (403, 429, 500, 400) faz o provedor falso recusar com esse código. */
export function fakeModel({ model, apiKey }: { model: string; apiKey: string }) {
  return new MockLanguageModelV4({
    modelId: model,
    doGenerate: async ({ tools }) => {
      const noTools = model === 'modelo-sem-ferramentas' && tools?.length
      const status = /-(400|401|403|429|500)/.exec(apiKey)?.[1] ?? (noTools ? '400' : undefined)
      if (status) {
        throw new APICallError({
          message: 'falha simulada',
          url: 'https://fake.invalid',
          requestBodyValues: {},
          statusCode: Number(status),
          isRetryable: false,
        })
      }
      return {
        content: [{ type: 'text', text: 'Resposta de teste.' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 500, text: 500, reasoning: 0 },
        },
        warnings: [],
      }
    },
  })
}

const FAKE_EMBEDDING_DIMENSIONS = 1536

/** Hash simples (FNV-1a) de uma palavra para uma posição do vetor. */
function bucketOf(word: string): number {
  let h = 2166136261
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619)
  return (h >>> 0) % FAKE_EMBEDDING_DIMENSIONS
}

/** Mesmo texto, mesmo vetor; textos que dividem palavras ficam próximos (cosseno alto). */
export function fakeEmbeddingVector(text: string): number[] {
  const vector = new Array<number>(FAKE_EMBEDDING_DIMENSIONS).fill(0)
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) vector[bucketOf(word)]! += 1
  const norm = Math.hypot(...vector)
  // Texto sem palavra: o vetor não pode ser nulo (o cosseno viraria NaN).
  if (norm === 0) vector[0] = 1
  return norm === 0 ? vector : vector.map((x) => x / norm)
}

export function fakeEmbeddingModel({ model, apiKey }: { model: string; apiKey: string }) {
  return new MockEmbeddingModelV4({
    modelId: model,
    maxEmbeddingsPerCall: 100,
    doEmbed: async ({ values }) => {
      const status = /-(400|401|403|429|500)/.exec(apiKey)?.[1]
      if (status) {
        throw new APICallError({
          message: 'falha simulada',
          url: 'https://fake.invalid',
          requestBodyValues: {},
          statusCode: Number(status),
          isRetryable: false,
        })
      }
      return {
        embeddings: values.map(fakeEmbeddingVector),
        usage: { tokens: values.reduce((n, v) => n + Math.ceil(v.length / 4), 0) },
        warnings: [],
      }
    },
  })
}
