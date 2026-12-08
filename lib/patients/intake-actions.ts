'use server'
// "Solicitar dados" e "Pacientes indicados" (1.12). Cada ação confere a clínica da tela
// (getOrgForWrite) e a permissão; o banco confere de novo, inclusive o alcance "só os meus".
// O link só é criado quando a pessoa envia ou copia. O token em claro volta só para essa tela.
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { canonicalOrigin } from '@/lib/auth/origin'
import { formatInstant } from '@/lib/dates'
import { sendEmail } from '@/lib/email/send'
import { getEmailConfig } from '@/lib/email/settings'
import { intakeEmail } from '@/lib/email/templates'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { generateIntakeToken } from './intake'
import { fillIntakeMessage, INTAKE_MESSAGE_MAX } from './intake-data'

const PatientId = z.uuid()
const Message = z
  .string()
  .max(INTAKE_MESSAGE_MAX)
  .refine((m) => m.trim() !== '')

export type IntakePanelData =
  | {
      ok: true
      error: null
      /** Como o paciente é chamado na mensagem: nome preferido ou o primeiro nome. */
      patientName: string
      clinicName: string
      phone: string | null
      email: string | null
      emailReady: boolean
      /** Há um link ainda válido: criar outro o cancela, e a tela pergunta antes. */
      hasOpenLink: boolean
    }
  | { ok: false; error: string }
export type IntakeLinkResult = { ok: true; error: null; url: string } | { ok: false; error: string }
export type ReferralsResult =
  | { ok: true; error: null; referrals: { id: string; name: string; since: string }[] }
  | { ok: false; error: string }

const fail = (error: string) => ({ ok: false as const, error })

async function context(renderedOrgId: string, permission: PermissionKey) {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  if (!(await checkPermission(permission)).allowed) return denied
  const client = await createAuditedServerClient()
  return client ? { refusal: null, org, client } : denied
}

type Ready = Extract<Awaited<ReturnType<typeof context>>, { refusal: null }>

function logDb(what: string, code: string | undefined, orgId: string) {
  logError(new Error(`intake: ${what}: ${code ?? 'sem código'}`), { route: 'patients', orgId })
}

/** Paciente que esta pessoa enxerga (RLS), não arquivado. */
async function readPatient(ctx: Ready, patientId: string) {
  const { data, error } = await ctx.client
    .from('patients')
    .select('full_name, preferred_name, phone_e164, email')
    .eq('organization_id', ctx.org.id)
    .eq('id', patientId)
    .is('archived_at', null)
    .maybeSingle()
  if (error) logDb('ler paciente', error.code, ctx.org.id)
  return data as {
    full_name: string
    preferred_name: string | null
    phone_e164: string | null
    email: string | null
  } | null
}

const calledName = (p: { full_name: string; preferred_name: string | null }) =>
  p.preferred_name || p.full_name.trim().split(/\s+/)[0]

const emailReady = async () =>
  process.env.EMAIL_TRANSPORT === 'log' || (await getEmailConfig()) !== null

export async function getIntakePanelData(
  renderedOrgId: string,
  patientId: string,
): Promise<IntakePanelData> {
  const id = PatientId.safeParse(patientId)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!id.success) return fail('patientNotFound')
  const patient = await readPatient(ctx, id.data)
  if (!patient) return fail('patientNotFound')
  const open = await ctx.client
    .from('patient_intake_links')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', ctx.org.id)
    .eq('patient_id', id.data)
    .is('used_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
  if (open.error) {
    logDb('ler links', open.error.code, ctx.org.id)
    return fail('generic')
  }
  return {
    ok: true,
    error: null,
    patientName: calledName(patient),
    clinicName: ctx.org.name,
    phone: patient.phone_e164,
    email: patient.email,
    emailReady: await emailReady(),
    hasOpenLink: (open.count ?? 0) > 0,
  }
}

/** Cria o link (o anterior do paciente deixa de valer) e devolve o endereço. */
async function newLink(ctx: Ready, patientId: string): Promise<IntakeLinkResult> {
  const origin = canonicalOrigin()
  const { token, sha256 } = generateIntakeToken()
  const { error } = await ctx.client.rpc('create_intake_link', {
    p_org: ctx.org.id,
    p_patient_id: patientId,
    p_token_sha256: sha256,
  })
  if (error) {
    if (error.message === 'patient_not_found') return fail('patientNotFound')
    if (error.code === '42501') return fail('forbidden')
    logDb('criar link', error.code, ctx.org.id)
    return fail('generic')
  }
  return { ok: true, error: null, url: `${origin}/c/${token}` }
}

export async function createIntakeLink(
  renderedOrgId: string,
  patientId: string,
): Promise<IntakeLinkResult> {
  const id = PatientId.safeParse(patientId)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!id.success) return fail('patientNotFound')
  return newLink(ctx, id.data)
}

/** Manda o convite para o e-mail que está na ficha (o destinatário nunca vem da tela). */
export async function emailIntakeLink(
  renderedOrgId: string,
  patientId: string,
  message: string,
): Promise<{ ok: true; error: null; url: string } | { ok: false; error: string; url?: string }> {
  const id = PatientId.safeParse(patientId)
  const text = Message.safeParse(message)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!text.success) return fail('invalidMessage')
  if (!id.success) return fail('patientNotFound')
  const patient = await readPatient(ctx, id.data)
  if (!patient) return fail('patientNotFound')
  if (!patient.email || !(await emailReady())) return fail('emailUnavailable')

  const link = await newLink(ctx, id.data)
  if (!link.ok) return link
  const locale = ctx.org.locale === 'pt-PT' ? 'pt-PT' : 'pt-BR'
  const sent = await sendEmail({
    to: patient.email,
    ...intakeEmail({
      locale,
      clinicName: ctx.org.name,
      actionUrl: link.url,
      personalMessage: fillIntakeMessage(text.data, {
        paciente: calledName(patient),
        clinica: ctx.org.name,
        link: link.url,
      }),
    }),
  })
  // O link anterior já foi cancelado: se o e-mail falhar, a tela precisa do novo para copiar.
  return sent.ok ? link : { ...fail('emailFailed'), url: link.url }
}

/** "Quem chegou por indicação de <paciente>": só quem esta pessoa já pode ver. */
export async function listReferrals(
  renderedOrgId: string,
  patientId: string,
): Promise<ReferralsResult> {
  const id = PatientId.safeParse(patientId)
  const ctx = await context(renderedOrgId, 'patients.view')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!id.success) return fail('patientNotFound')
  const { data, error } = await ctx.client
    .from('patients')
    .select('id, full_name, created_at')
    .eq('organization_id', ctx.org.id)
    .eq('referred_by_patient_id', id.data)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) {
    logDb('indicados', error.code, ctx.org.id)
    return fail('generic')
  }
  return {
    ok: true,
    error: null,
    referrals: (data as { id: string; full_name: string; created_at: string }[]).map((p) => ({
      id: p.id,
      name: p.full_name,
      since: formatInstant(p.created_at, ctx.org.locale, ctx.org.timezone, 'short'),
    })),
  }
}
