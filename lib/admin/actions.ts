'use server'
// Ações de servidor da administração da plataforma. Cada ação confere o administrador (com
// MFA) e o banco confere de novo dentro de cada função platform_*. A escrita vai com o
// contexto de auditoria assinado, origem 'support'.
import { createHash, randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import {
  savePlatformAiCredential,
  setPlatformAiChoice,
  testPlatformAiCredential,
} from '@/lib/admin/ai-actions'
import {
  createWithFreeSlug,
  newClinicSchema,
  readAllowance,
  readMaxChannels,
  readNewClinicAi,
  slugify,
} from '@/lib/admin/clinic-form'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { acceptPath } from '@/lib/auth/accept-params'
import { canonicalOrigin } from '@/lib/auth/origin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getCountryConfig } from '@/lib/country'
import { sendEmail } from '@/lib/email/send'
import { inviteEmail, type EmailLocale } from '@/lib/email/templates'
import { MODULES } from '@/lib/modules/catalog'
import { logError } from '@/lib/observability/log-error'

export type AdminFormState = { error: string | null }

const text = (fd: FormData, name: string) => {
  const v = fd.get(name)
  return typeof v === 'string' ? v.trim() : ''
}

// Código de erro do banco (message) -> chave do texto em messages › admin.errors.
const KNOWN_ERRORS: Record<string, string> = {
  slug_taken: 'slugTaken',
  invalid_name: 'invalidName',
  invalid_country_currency: 'invalidCountry',
  invalid_locale: 'invalidCountry',
  invalid_timezone: 'invalidTimezone',
  clinic_already_has_members: 'alreadyHasMembers',
  user_not_found: 'inviteFailed',
  invalid_email: 'invalidEmail',
  invalid_module: 'generic',
  invalid_module_value: 'generic',
  invalid_allowance: 'invalidAllowance',
  invalid_max_users: 'invalidMaxUsers',
  below_current_usage: 'belowCurrentUsage',
  invalid_max_channels: 'invalidMaxChannels',
}

const errorKey = (message: string | undefined) => KNOWN_ERRORS[message ?? ''] ?? 'generic'

async function db() {
  await requirePlatformAdmin()
  const client = await createAuditedServerClient('support')
  if (!client) throw new Error('Sem sessão')
  return client
}

/**
 * Gera o convite no Auth (cria o usuário e devolve o token do link, sem mandar e-mail) e o
 * vínculo "convidado" na clínica. O e-mail sai pelo app (Resend), com link para /auth/accept.
 */
async function inviteFirstAdmin(
  client: Awaited<ReturnType<typeof db>>,
  orgId: string,
  email: string,
): Promise<string | null> {
  // O banco confirma ANTES que dá para convidar: sem conta nem e-mail por clínica recusada.
  const { error: checkError } = await client.rpc('platform_check_invite', { p_org: orgId })
  if (checkError) return errorKey(checkError.message)

  const clinicRes = await client.rpc('platform_get_clinic', { p_org: orgId })
  const clinic = (Array.isArray(clinicRes.data) ? clinicRes.data[0] : null) as {
    name: string
    locale: string
  } | null
  if (!clinic) return 'generic'

  const admin = createSupabaseAdminClient()
  const { data: allowed } = await admin.rpc('allow_email_request', {
    p_email_sha256: createHash('sha256').update(email.toLowerCase()).digest('hex'),
    p_kind: 'invite',
  })
  if (allowed !== true) return 'rateLimited'

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'invite',
    email,
  })
  const tokenHash = link?.properties?.hashed_token
  if (linkError || !tokenHash) {
    return linkError?.code === 'email_exists' ? 'userExists' : 'inviteFailed'
  }
  const { error } = await client.rpc('platform_invite_first_admin', {
    p_org: orgId,
    p_email: email,
  })
  if (error) return errorKey(error.message)

  const url = new URL(acceptPath(tokenHash, 'invite', orgId), canonicalOrigin())
  const locale: EmailLocale = clinic.locale === 'pt-PT' ? 'pt-PT' : 'pt-BR'
  const sent = await sendEmail({
    to: email,
    ...inviteEmail({ locale, clinicName: clinic.name, actionUrl: url.toString() }),
  })
  return sent.ok ? null : sent.error === 'not_configured' ? 'emailNotConfigured' : 'inviteFailed'
}

/**
 * Liga os módulos de IA marcados no cadastro e grava a cota única. Roda com a clínica já criada:
 * a falha não desfaz nada, vai para o registro de erros e a tela da clínica avisa.
 */
async function saveNewClinicAi(
  client: Awaited<ReturnType<typeof db>>,
  orgId: string,
  ai: { modules: readonly string[]; cents: number | null },
): Promise<'aiNotSaved' | null> {
  const failed = (error: { code?: string; message: string }) => {
    logError(new Error(`createClinic IA: ${error.code ?? ''} ${error.message}`), {
      route: 'admin.createClinic',
    })
    return 'aiNotSaved' as const
  }
  for (const key of ai.modules) {
    const { error } = await client.rpc('platform_set_module', {
      p_org: orgId,
      p_key: key,
      p_enabled: true,
      p_allowance_cents: null,
    })
    if (error) return failed(error)
  }
  if (ai.cents !== null) {
    const { error } = await client.rpc('platform_set_ai_allowance', {
      p_org: orgId,
      p_cents: ai.cents,
    })
    if (error) return failed(error)
  }
  return null
}

/**
 * A chave opcional da IA incluída, depois de a clínica existir: grava, testa e define o modelo
 * padrão. Devolve o que faltou, para a ficha dela avisar; nada aqui desfaz a clínica.
 */
async function saveNewClinicKey(orgId: string, name: string, fd: FormData): Promise<string[]> {
  const apiKey = text(fd, 'aiKeySecret')
  if (!apiKey) return []
  const id = randomUUID()
  const key = new FormData()
  key.set('id', id)
  key.set('label', text(fd, 'aiKeyLabel') || `Clinic-AI · ${name}`.slice(0, 60).trim())
  key.set('provider', text(fd, 'aiKeyProvider'))
  key.set('apiKey', apiKey)
  key.set('baseUrl', text(fd, 'aiKeyBaseUrl'))
  if (!(await savePlatformAiCredential(orgId, null, key)).ok) return ['aiKeyNotSaved']

  const failures: string[] = []
  if (!(await testPlatformAiCredential(orgId, id)).ok) failures.push('aiKeyNotValidated')
  const choice = new FormData()
  choice.set('point', '')
  choice.set('credentialId', id)
  choice.set('model', text(fd, 'aiKeyModel'))
  // Sem modelo a ação recusa: é o mesmo aviso de quem não conseguiu gravar.
  const chosen = await setPlatformAiChoice(orgId, null, choice)
  if (!chosen.ok) {
    failures.push(chosen.error === 'priceRequired' ? 'aiModelPriceRequired' : 'aiModelNotSaved')
  }
  return failures
}

/** Recusa na criação da clínica: o que não tem texto próprio vai para o registro de erros. */
function createFailure(error: { code?: string; message: string } | null): AdminFormState {
  const key = errorKey(error?.message)
  if (key === 'generic') {
    logError(new Error(`createClinic: ${error?.code ?? ''} ${error?.message ?? 'sem retorno'}`), {
      route: 'admin.createClinic',
    })
  }
  return { error: key }
}

export async function createClinic(_prev: AdminFormState, fd: FormData): Promise<AdminFormState> {
  const client = await db()
  const parsed = newClinicSchema.safeParse({
    name: text(fd, 'name'),
    country: text(fd, 'country'),
    locale: text(fd, 'locale'),
    timezone: text(fd, 'timezone'),
    adminEmail: text(fd, 'adminEmail'),
  })
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'generic' }
  const input = parsed.data
  // Cota escrita errado: recusa antes de criar qualquer coisa.
  const ai = readNewClinicAi(fd)
  if ('error' in ai) return { error: ai.error }
  // Sem o campo vale o padrão do banco (1).
  const maxChannels = fd.has('maxChannels') ? readMaxChannels(text(fd, 'maxChannels')) : 1
  if (maxChannels === null) return { error: 'invalidMaxChannels' }

  // E-mail que já tem conta não pode receber o convite: recusa ANTES de criar a clínica.
  const account = await client.rpc('platform_email_has_account', { p_email: input.adminEmail })
  if (account.error || typeof account.data !== 'boolean') return createFailure(account.error)
  if (account.data) return { error: 'userExists' }

  const { data, error } = await createWithFreeSlug(slugify(input.name), (slug) =>
    client.rpc('platform_create_clinic', {
      p_name: input.name,
      p_slug: slug,
      p_country: input.country,
      p_currency: getCountryConfig(input.country).currency,
      p_locale: input.locale,
      p_timezone: input.timezone,
    }),
  )
  if (error || typeof data !== 'string') return createFailure(error)

  const aiError = await saveNewClinicAi(client, data, ai)
  let channelsError: string | null = null
  if (maxChannels !== 1) {
    const res = await client.rpc('platform_set_max_channels', { p_org: data, p_max: maxChannels })
    if (res.error) {
      logError(new Error(`createClinic canais: ${res.error.code ?? ''} ${res.error.message}`), {
        route: 'admin.createClinic',
      })
      channelsError = errorKey(res.error.message)
    }
  }
  const keyErrors = await saveNewClinicKey(data, input.name, fd)
  const inviteError = await inviteFirstAdmin(client, data, input.adminEmail)
  revalidatePath('/admin', 'layout')
  // A clínica já existe; o que falhou depois (IA, limite, convite) a tela dela mostra e deixa refazer.
  const errors = [aiError, ...keyErrors, channelsError, inviteError].filter(
    (e): e is string => e !== null,
  )
  const query = errors.map((e) => `erro=${e}`).join('&')
  redirect(`/admin/clinics/${data}${query ? `?${query}` : ''}`)
}

export async function inviteAdmin(
  orgId: string,
  _prev: AdminFormState,
  fd: FormData,
): Promise<AdminFormState> {
  const client = await db()
  const parsed = z
    .object({ orgId: z.uuid(), email: z.string().min(1).max(320).includes('@') })
    .safeParse({ orgId, email: text(fd, 'adminEmail') })
  if (!parsed.success) {
    return {
      error: parsed.error.issues.some((i) => i.path[0] === 'email') ? 'invalidEmail' : 'generic',
    }
  }
  const { email } = parsed.data
  const err = await inviteFirstAdmin(client, orgId, email)
  if (err) return { error: err }
  revalidatePath(`/admin/clinics/${orgId}`)
  return { error: null }
}

/** Liga ou desliga um módulo. A recusa volta no estado, para a tela avisar. */
export async function setModule(orgId: string, key: string, fd: FormData): Promise<AdminFormState> {
  const client = await db()
  if (!z.object({ orgId: z.uuid(), key: z.enum(MODULES) }).safeParse({ orgId, key }).success) {
    return { error: 'generic' }
  }
  const enabled = fd.get('enabled') === 'on'
  // A franquia antiga por módulo não é mais usada (a cota é da clínica toda), mas
  // platform_set_module grava o que recebe: devolve o valor que já estava, para não apagá-lo.
  const current = await client.rpc('platform_list_modules', { p_org: orgId })
  if (current.error) return { error: errorKey(current.error.message) }
  const row = (
    current.data as { module_key: string; ai_allowance_cents: number | null }[] | null
  )?.find((m) => m.module_key === key)
  const { error } = await client.rpc('platform_set_module', {
    p_org: orgId,
    p_key: key,
    p_enabled: enabled,
    p_allowance_cents: row?.ai_allowance_cents ?? null,
  })
  if (error) return { error: errorKey(error.message) }
  revalidatePath(`/admin/clinics/${orgId}`)
  return { error: null }
}

/** Cota mensal de IA da clínica na chave da plataforma, em dólar. Vazio = sem cota. */
export async function setAiAllowance(orgId: string, fd: FormData): Promise<AdminFormState> {
  const client = await db()
  if (!z.uuid().safeParse(orgId).success) return { error: 'generic' }
  const allowance = readAllowance(text(fd, 'aiAllowance'))
  if ('error' in allowance) return { error: allowance.error }
  const { error } = await client.rpc('platform_set_ai_allowance', {
    p_org: orgId,
    p_cents: allowance.cents,
  })
  if (error) return { error: errorKey(error.message) }
  revalidatePath(`/admin/clinics/${orgId}`)
  return { error: null }
}

/** Máximo de usuários (ativos + convidados) do plano da clínica. O banco confere tudo de novo. */
export async function setMaxUsers(orgId: string, fd: FormData): Promise<AdminFormState> {
  const client = await db()
  if (!z.uuid().safeParse(orgId).success) return { error: 'generic' }
  const max = z
    .string()
    .regex(/^\d{1,3}$/)
    .safeParse(text(fd, 'maxUsers'))
  if (!max.success) return { error: 'invalidMaxUsers' }
  const { error } = await client.rpc('platform_set_max_users', {
    p_org: orgId,
    p_max: Number(max.data),
  })
  if (error) return { error: errorKey(error.message) }
  revalidatePath(`/admin/clinics/${orgId}`)
  return { error: null }
}

/** Máximo de números de WhatsApp do plano da clínica. O banco confere tudo de novo. */
export async function setMaxChannels(orgId: string, fd: FormData): Promise<AdminFormState> {
  const client = await db()
  if (!z.uuid().safeParse(orgId).success) return { error: 'generic' }
  const max = readMaxChannels(text(fd, 'maxChannels'))
  if (max === null) return { error: 'invalidMaxChannels' }
  const { error } = await client.rpc('platform_set_max_channels', { p_org: orgId, p_max: max })
  if (error) return { error: errorKey(error.message) }
  revalidatePath(`/admin/clinics/${orgId}`)
  return { error: null }
}
