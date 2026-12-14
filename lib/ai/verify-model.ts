// SÓ SERVIDOR. Confere se o modelo escolhido responde e aceita ferramentas: uma chamada curta com
// uma ferramenta falsa.
import 'server-only'
import { generateText, jsonSchema, tool, type LanguageModel } from 'ai'
import { CALL_TIMEOUT_MS, defaultModels, errorCode, NO_STORE, type ModelTarget } from './call'

export type ModelCheck = 'ok' | 'invalid_key' | 'rate_limited' | 'no_tools' | 'unreachable'

export async function verifyModel(
  step: ModelTarget,
  deps: { model?: (step: ModelTarget) => LanguageModel; timeoutMs?: number } = {},
): Promise<ModelCheck> {
  const timeoutMs = deps.timeoutMs ?? CALL_TIMEOUT_MS
  const model = (deps.model ?? defaultModels(timeoutMs))(step)
  const signal = AbortSignal.timeout(timeoutMs)
  try {
    await generateText({
      model,
      prompt: 'Chame a ferramenta ping.',
      tools: { ping: tool({ inputSchema: jsonSchema({ type: 'object', properties: {} }) }) },
      maxOutputTokens: 500,
      maxRetries: 0,
      abortSignal: signal,
      providerOptions: NO_STORE,
    })
    return 'ok'
  } catch (error) {
    const code = errorCode(error, signal, step.provider)
    if (code === 'unauthorized' || code === 'forbidden' || code === 'invalid_key') {
      return 'invalid_key'
    }
    if (code === 'rate_limited') return 'rate_limited'
    return code === 'bad_request' || code === 'model_not_found' ? 'no_tools' : 'unreachable'
  }
}
