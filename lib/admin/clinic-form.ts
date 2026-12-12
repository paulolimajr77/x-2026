// Formulário "Nova clínica": fusos por país, endereço interno (slug) gerado do nome e
// validação do envio. Módulo puro (sem servidor): serve ao servidor, à tela e aos testes.
// `labelKey` é chave de messages/*.json › admin; a mensagem de erro é chave de admin.errors.
import { z } from 'zod'
import { AI_MODULES, parseUsdToCents, type AiModule } from '@/lib/ai/currency'
import type { CountryCode } from '@/lib/country'

export const TIMEZONES = {
  BR: [
    { id: 'America/Sao_Paulo', labelKey: 'timezones.saoPaulo' },
    { id: 'America/Manaus', labelKey: 'timezones.manaus' },
    { id: 'America/Rio_Branco', labelKey: 'timezones.rioBranco' },
    { id: 'America/Noronha', labelKey: 'timezones.noronha' },
  ],
  PT: [
    { id: 'Europe/Lisbon', labelKey: 'timezones.lisbon' },
    { id: 'Atlantic/Azores', labelKey: 'timezones.azores' },
  ],
} as const satisfies Record<CountryCode, readonly { id: string; labelKey: string }[]>

export function isValidTimezone(country: CountryCode, timezone: string): boolean {
  return TIMEZONES[country].some((zone) => zone.id === timezone)
}

// O banco exige o endereço com 3 a 60 caracteres (platform_create_clinic).
const SLUG_MIN = 3
const SLUG_MAX = 60
const SLUG_FALLBACK = 'clinica'
const SLUG_ATTEMPTS = 20

const cut = (slug: string, max: number) => slug.slice(0, max).replace(/-+$/, '')

/** Nome -> endereço interno. Nome curto demais ganha o prefixo "clinica-" ("Zé" -> clinica-ze). */
export function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!base) return SLUG_FALLBACK
  return cut(base.length < SLUG_MIN ? `${SLUG_FALLBACK}-${base}` : base, SLUG_MAX)
}

type DbError = { code?: string; message: string }

const isSlugTaken = (error: DbError) =>
  error.message === 'slug_taken' ||
  // Duas criações ao mesmo tempo passam pela conferência e param na unicidade da coluna.
  (error.code === '23505' && error.message.includes('organizations_slug_key'))

/**
 * Chama `create` com slug, slug-2, … slug-20 enquanto o banco recusar por endereço repetido.
 * Sucesso ou qualquer outro erro volta na hora.
 */
export async function createWithFreeSlug<R extends { error: DbError | null }>(
  base: string,
  create: (slug: string) => PromiseLike<R>,
): Promise<R> {
  let result = await create(base)
  for (let n = 2; n <= SLUG_ATTEMPTS && result.error && isSlugTaken(result.error); n++) {
    const suffix = `-${n}`
    result = await create(`${cut(base, SLUG_MAX - suffix.length)}${suffix}`)
  }
  return result
}

const trimmed = z.string().transform((s) => s.trim())

export const newClinicSchema = z
  .object({
    name: trimmed.pipe(z.string().min(1, 'invalidName').max(120, 'invalidName')),
    country: z.enum(['BR', 'PT'], 'invalidCountry'),
    locale: z.enum(['pt-BR', 'pt-PT'], 'invalidCountry'),
    timezone: z.string('invalidTimezone'),
    adminEmail: trimmed.pipe(z.string().max(320, 'invalidEmail').includes('@', 'invalidEmail')),
  })
  .refine((v) => isValidTimezone(v.country, v.timezone), {
    message: 'invalidTimezone',
    path: ['timezone'],
  })

/** Nome do interruptor de um módulo no formulário "Nova clínica". */
export const moduleField = (moduleKey: AiModule) => `module_${moduleKey}`

/** Texto do campo da cota -> centavos de US$. Vazio = sem cota (nulo). */
export function readAllowance(
  raw: string,
): { cents: number | null } | { error: 'invalidAllowance' } {
  if (raw.trim() === '') return { cents: null }
  const cents = parseUsdToCents(raw)
  return cents === null ? { error: 'invalidAllowance' } : { cents }
}

/** Máximo de números de WhatsApp do plano (1 a 50); null = inválido. */
export function readMaxChannels(raw: string): number | null {
  const max = /^\d{1,2}$/.test(raw) ? Number(raw) : 0
  return max >= 1 && max <= 50 ? max : null
}

/**
 * A seção "Inteligência artificial" da nova clínica: módulos de IA marcados e a cota única.
 * Sem módulo marcado o campo da cota nem aparece na tela: o que vier nele é ignorado.
 */
export function readNewClinicAi(
  fd: FormData,
): { modules: AiModule[]; cents: number | null } | { error: 'invalidAllowance' } {
  const modules = AI_MODULES.filter((key) => fd.get(moduleField(key)) === 'on')
  if (modules.length === 0) return { modules, cents: null }
  const raw = fd.get('aiAllowance')
  const allowance = readAllowance(typeof raw === 'string' ? raw : '')
  return 'error' in allowance ? allowance : { modules, cents: allowance.cents }
}
