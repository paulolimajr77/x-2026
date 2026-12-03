'use server'
// Ações de servidor da aparência.
//
// saveAppearance grava a aparência da clínica: a clínica vem de getOrgForWrite() (a ativa; o id
// da tela só é comparado), exige clinic_settings.profile_edit, valida com zod e grava com o
// contexto de auditoria assinado; o banco confere de novo (RLS e restrições).
//
// setThemePreference é a escolha de quem usa este navegador: fica num cookie, não vai ao banco.
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { THEME_COOKIE, appearanceSchema, themeSchema, type AppearanceFormState } from './schema'

const fail = (error: AppearanceFormState['error']): AppearanceFormState => ({ ok: false, error })

export async function saveAppearance(
  renderedOrgId: string,
  _: AppearanceFormState,
  form: FormData,
): Promise<AppearanceFormState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  const permission = await checkPermission('clinic_settings.profile_edit')
  if (!permission.allowed) return fail('forbidden')

  const parsed = appearanceSchema.safeParse(
    Object.fromEntries(Object.keys(appearanceSchema.shape).map((key) => [key, form.get(key)])),
  )
  if (!parsed.success) {
    const badColor = parsed.error.issues.some((issue) => issue.path[0] === 'accent')
    return fail(badColor ? 'invalidAccent' : 'invalidValue')
  }

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { data, error } = await client
    .from('clinic_appearance')
    .update(parsed.data)
    .eq('organization_id', org.id)
    .select('organization_id')
  if (error) {
    if (error.code === '42501') return fail('forbidden')
    logError(new Error(`Aparência: falha ao gravar: ${error.message}`), {
      route: 'saveAppearance',
      orgId: org.id,
    })
    return fail('generic')
  }
  // RLS que não encontra a linha devolve 0 linhas, sem erro: é recusa.
  if (!data || data.length !== 1) return fail('forbidden')

  // A aparência vale para a casca inteira.
  revalidatePath('/', 'layout')
  return { ok: true, error: null }
}

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365

export async function setThemePreference(form: FormData): Promise<void> {
  const parsed = themeSchema.safeParse(form.get('theme'))
  if (!parsed.success) return
  ;(await cookies()).set(THEME_COOKIE, parsed.data, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ONE_YEAR_SECONDS,
  })
}
