// Provedores de IA e o que as ações da clínica e da plataforma dividem. Os provedores são os mesmos
// dos checks do banco; os usos ("pontos") moram em ./points.
import { z } from 'zod'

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

/** "Onde obter a chave": a página de chaves de API de cada provedor. */
export const AI_KEY_PAGE: Record<AiProvider, string | null> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  custom: null,
}

export const isModelId = (v: string): boolean => /^[A-Za-z0-9._:/-]{1,120}$/.test(v)

// Contexto da cifra: o texto cifrado de um dono não abre na linha de outro.
export const orgKeyContext = (orgId: string, provider: AiProvider): string =>
  `ai:org:${orgId}:${provider}`
export const includedKeyContext = (orgId: string, credentialId: string): string =>
  `ai:included:${orgId}:${credentialId}`

// ---- Ações de servidor (clínica e plataforma). As mensagens são chaves de aiSettings.errors. ----

/** `uses`: onde a chave em uso aparece ('default' e ids de uso). */
export type AiActionResult = { ok: boolean; error?: string; uses?: string[] }

/** Id de chave vindo de formulário: vazio = nenhuma. */
export const optionalId = z.union([z.uuid(), z.literal('')], 'generic')

/** Formulário de chave. Chave vazia = manter a guardada; endereço só no provedor próprio. */
export const credentialSchema = (
  parseUrl: (raw: string) => { ok: true; url: string } | { ok: false },
) =>
  z
    .object({
      // Vazio = chave nova.
      id: optionalId.default(''),
      label: z.string('invalidLabel').trim().min(1, 'invalidLabel').max(60, 'invalidLabel'),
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
  label_taken: 'labelTaken',
  provider_not_supported: 'providerNotSupported',
  price_required: 'priceRequired',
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
