// SÓ PARA TESTES (AI_TRANSPORT=fake): modelo que responde sem sair pela internet.
import 'server-only'
import { APICallError } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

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
