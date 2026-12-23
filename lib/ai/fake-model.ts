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
    doGenerate: async ({ tools, prompt }) => {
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
      const call = tools?.some((t) => t.name === 'send_message') ? agentScript(prompt, tools) : null
      return {
        content: call
          ? [{ type: 'tool-call', toolCallId: `fake-${call.toolName}`, ...call }]
          : [{ type: 'text', text: 'Resposta de teste.' }],
        finishReason: { unified: call ? 'tool-calls' : 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 500, text: 500, reasoning: 0 },
        },
        warnings: [],
      }
    },
  })
}

type Generate = Parameters<MockLanguageModelV4['doGenerate']>[0]

/** Turno do agente: consulta a clínica se perguntam a morada, envia uma vez e termina. */
function agentScript(prompt: Generate['prompt'], tools: NonNullable<Generate['tools']>) {
  const results = prompt.flatMap((m) =>
    m.role === 'tool' ? m.content.filter((part) => part.type === 'tool-result') : [],
  )
  if (results.some((r) => r.toolName === 'send_message')) return null
  const info = results.find((r) => r.toolName === 'clinic_info')
  const asked = JSON.stringify(prompt.findLast((m) => m.role === 'user')?.content ?? '')
  if (!info && /endere|morada/i.test(asked) && tools.some((t) => t.name === 'clinic_info')) {
    return { toolName: 'clinic_info', input: '{}' }
  }
  const value = info?.output.type === 'json' ? info.output.value : null
  const address = (value as { address?: string | null } | null)?.address
  // "confirmem": promete consultar a equipa sem chamar a ferramenta (o fim do turno passa).
  const text = /confirmem/i.test(asked)
    ? 'Vou pedir à equipa que confirme.'
    : address || 'Resposta de teste.'
  return { toolName: 'send_message', input: JSON.stringify({ text, final: true }) }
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
