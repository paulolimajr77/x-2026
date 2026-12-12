// Provedores e usos ("pontos") de IA. As mesmas listas dos checks da migration
// 20261212000300_ai_providers.sql (app.ai_point_module espelha POINT_MODULE).
import { z } from 'zod'
import type { ModuleKey } from '@/lib/modules/catalog'

export const AI_PROVIDERS = [
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'deepseek',
  'custom',
] as const

export type AiProvider = (typeof AI_PROVIDERS)[number]

/** Para onde o texto vai: país da sede do provedor; null = não declarado. */
export const AI_PROVIDER_COUNTRY: Record<AiProvider, 'US' | 'CN' | null> = {
  anthropic: 'US',
  openai: 'US',
  google: 'US',
  openrouter: 'US',
  deepseek: 'CN',
  custom: null,
}

export const AI_POINTS = [
  'attendance',
  'followup',
  'assistant',
  'records',
  'classifier',
  'embeddings',
] as const

export type AiPoint = (typeof AI_POINTS)[number]

export const POINT_MODULE: Record<AiPoint, ModuleKey> = {
  attendance: 'ai_agent',
  followup: 'ai_agent',
  classifier: 'ai_agent',
  embeddings: 'ai_agent',
  assistant: 'internal_assistant',
  records: 'ai_records',
}

export const isModelId = (v: string): boolean => /^[A-Za-z0-9._:/-]{1,120}$/.test(v)

// Contexto da cifra: o texto cifrado de um dono não abre na linha de outro.
export const orgKeyContext = (orgId: string, provider: AiProvider): string =>
  `ai:org:${orgId}:${provider}`
export const platformKeyContext = (provider: AiProvider): string => `ai:platform:${provider}`

// Nem todo provedor tem embeddings (v1).
const EMBEDDING_PROVIDERS: readonly AiProvider[] = ['openai', 'google', 'custom']
export const providerServes = (point: AiPoint, provider: AiProvider): boolean =>
  point !== 'embeddings' || EMBEDDING_PROVIDERS.includes(provider)

// ---- Ações de servidor (clínica e plataforma). As mensagens são chaves de aiSettings.errors. ----

export type AiActionResult = { ok: boolean; error?: string }

/** Formulário de chave. Chave vazia = manter a guardada; endereço só no provedor próprio. */
export const credentialSchema = (
  parseUrl: (raw: string) => { ok: true; url: string } | { ok: false },
) =>
  z
    .object({
      provider: z.enum(AI_PROVIDERS, 'generic'),
      // Sem espaço nem controle: o banco guarda os 4 últimos caracteres.
      apiKey: z
        .string()
        .trim()
        .regex(/^$|^[\x21-\x7e]{8,512}$/, 'invalidKey')
        .default(''),
      baseUrl: z.string().trim().default(''),
    })
    .transform((v, ctx) => {
      if (v.provider !== 'custom') return { ...v, baseUrl: null }
      const parsed = parseUrl(v.baseUrl)
      if (parsed.ok) return { ...v, baseUrl: parsed.url }
      ctx.addIssue({ code: 'custom', message: 'invalidBaseUrl' })
      return z.NEVER
    })

const DB_ERRORS: Record<string, string> = {
  terms_required: 'termsRequired',
  key_required: 'keyRequired',
  credential_in_use: 'credentialInUse',
  credential_disabled: 'credentialDisabled',
  credential_not_found: 'credentialNotFound',
  module_off: 'moduleOff',
}

/** Erro conhecido do banco; null = inesperado (quem chama registra e mostra o genérico). */
export const aiDbErrorKey = (error: { code?: string; message: string }): string | null =>
  error.code === '42501' ? 'forbidden' : (DB_ERRORS[error.message] ?? null)

export const KEY_TEST_ERROR = {
  ok: null,
  invalid_key: 'invalidKey',
  unreachable: 'unreachable',
  blocked: 'invalidBaseUrl',
} as const
