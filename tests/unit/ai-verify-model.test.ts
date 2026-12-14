// Verificação do modelo escolhido (2.7): uma chamada com uma ferramenta falsa. Modelo de ai/test.
import { APICallError } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { verifyModel } from '@/lib/ai/verify-model'

const STEP = { provider: 'openai', model: 'modelo-a', apiKey: 'sk-teste', baseUrl: null } as const

const run = (doGenerate: MockLanguageModelV4['doGenerate'], timeoutMs?: number) => {
  const model = new MockLanguageModelV4({ doGenerate })
  return { model, result: verifyModel(STEP, { model: () => model, timeoutMs }) }
}

const fails = (statusCode?: number) => async () => {
  throw new APICallError({
    message: 'falhou',
    url: 'https://x',
    requestBodyValues: {},
    statusCode,
    isRetryable: false,
  })
}

describe('verifyModel', () => {
  it('ok: chama o modelo com uma única ferramenta', async () => {
    const { model, result } = run(async ({ tools }) => ({
      content: [
        { type: 'tool-call', toolCallId: 'c1', toolName: tools?.[0]?.name ?? '', input: '{}' },
      ],
      finishReason: { unified: 'tool-calls', raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      },
      warnings: [],
    }))
    expect(await result).toBe('ok')
    expect(model.doGenerateCalls[0].tools).toHaveLength(1)
  })

  it.each([
    [401, 'invalid_key'],
    [403, 'invalid_key'],
    [429, 'rate_limited'],
    [400, 'no_tools'],
    [404, 'no_tools'],
    [500, 'unreachable'],
    [503, 'unreachable'],
    [undefined, 'unreachable'],
  ] as const)('HTTP %s: %s', async (status, expected) => {
    expect(await run(fails(status)).result).toBe(expected)
  })

  it('tempo esgotado: unreachable', async () => {
    const { result } = run(
      ({ abortSignal }) =>
        new Promise((_, reject) => {
          abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))
        }),
      30,
    )
    expect(await result).toBe('unreachable')
  })
})
