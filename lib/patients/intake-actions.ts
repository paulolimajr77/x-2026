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
import {
  intakeHistorySummary,
  type IntakeChannel,
  type IntakeHistoryRow,
  type IntakeSummary,
} from './intake-history'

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

export type IntakeHistoryResult =
  | {
      ok: true
      error: null
      rows: (IntakeHistoryRow & {
        createdAtText: string
        statusDateText: string | null
        consentAcceptedAtText: string | null
        consentRevokedAtText: string | null
      })[]
      summary: IntakeSummary | null
    }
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
async function newLink(
  ctx: Ready,
  patientId: string,
  channel: IntakeChannel,
): Promise<IntakeLinkResult> {
  const origin = canonicalOrigin()
  const { token, sha256 } = generateIntakeToken()
  const { error } = await ctx.client.rpc('create_intake_link', {
    p_org: ctx.org.id,
    p_patient_id: patientId,
    p_token_sha256: sha256,
    p_channel: channel,
  })
  if (error) {
    if (error.message === 'patient_not_found') return fail('patientNotFound')
    if (error.code === '42501') return fail('forbidden')
    logDb('criar link', error.code, ctx.org.id)
    return fail('generic')
  }
  return { ok: true, error: null, url: `${origin}/c/${token}` }
}

// O e-mail tem ação própria (emailIntakeLink): aqui só WhatsApp e Copiar.
const LinkChannel = z.enum(['whatsapp', 'copy'])

export async function createIntakeLink(
  renderedOrgId: string,
  patientId: string,
  channel: 'whatsapp' | 'copy',
): Promise<IntakeLinkResult> {
  const id = PatientId.safeParse(patientId)
  const way = LinkChannel.safeParse(channel)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!way.success) return fail('invalidChannel')
  if (!id.success) return fail('patientNotFound')
  return newLink(ctx, id.data, way.data)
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

  const link = await newLink(ctx, id.data, 'email')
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

type HistoryDb = {
  id: string
  channel: IntakeChannel | null
  status: IntakeHistoryRow['status']
  created_at: string
  created_by_name: string | null
  used_at: string | null
  expires_at: string
  consent_id: string | null
  consent_accepted_at: string | null
  consent_text_version: string | null
  consent_revoked_at: string | null
  consent_revoked_by_name: string | null
  consent_revoke_reason: string | null
}

/** Pedidos de dados deste paciente, do mais novo ao mais antigo, e o resumo do cabeçalho. */
export async function listIntakeHistory(
  renderedOrgId: string,
  patientId: string,
): Promise<IntakeHistoryResult> {
  const id = PatientId.safeParse(patientId)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!id.success) return fail('patientNotFound')
  const { data, error } = await ctx.client.rpc('patient_intake_history', {
    p_org: ctx.org.id,
    p_patient_id: id.data,
  })
  if (error) {
    if (error.message === 'patient_not_found') return fail('patientNotFound')
    if (error.code === '42501') return fail('forbidden')
    logDb('histórico', error.code, ctx.org.id)
    return fail('generic')
  }
  const { locale, timezone } = ctx.org
  const rows = (data as HistoryDb[]).map((r) => {
    const row: IntakeHistoryRow = {
      id: r.id,
      channel: r.channel,
      status: r.status,
      createdAt: r.created_at,
      createdByName: r.created_by_name,
      usedAt: r.used_at,
      expiresAt: r.expires_at,
      consent:
        r.consent_id && r.consent_accepted_at && r.consent_text_version
          ? {
              id: r.consent_id,
              acceptedAt: r.consent_accepted_at,
              textVersion: r.consent_text_version,
              revokedAt: r.consent_revoked_at,
              revokedByName: r.consent_revoked_by_name,
              revokeReason: r.consent_revoke_reason,
            }
          : null,
    }
    const at = (v: string | null) => (v ? formatInstant(v, locale, timezone, 'dateTime') : null)
    const statusAt = r.status === 'filled' ? r.used_at : r.status === 'open' ? r.expires_at : null
    return {
      ...row,
      createdAtText: formatInstant(r.created_at, locale, timezone, 'dateTime'),
      statusDateText: statusAt ? formatInstant(statusAt, locale, timezone, 'dayMonthYear') : null,
      consentAcceptedAtText: at(r.consent_accepted_at),
      consentRevokedAtText: at(r.consent_revoked_at),
    }
  })
  return { ok: true, error: null, rows, summary: intakeHistorySummary(rows, locale, timezone) }
}

const ConsentId = z.uuid()
const RevokeReason = z.string().trim().min(5).max(200)

const CONSENT_ERRORS: Record<string, string> = {
  forbidden: 'forbidden',
  consent_not_found: 'consentNotFound',
  already_revoked: 'alreadyRevoked',
  invalid_reason: 'invalidReason',
}

function consentError(error: { message: string; code?: string }, orgId: string) {
  const key = CONSENT_ERRORS[error.message] ?? (error.code === '42501' ? 'forbidden' : null)
  if (key) return fail(key)
  logDb('aceite', error.code, orgId)
  return fail('generic')
}

/** Revoga o aceite a pedido do paciente. Nada é apagado: o banco guarda quem, quando e por quê. */
export async function revokeConsent(
  renderedOrgId: string,
  consentId: string,
  reason: string,
): Promise<{ ok: true; error: null } | { ok: false; error: string }> {
  const id = ConsentId.safeParse(consentId)
  const why = RevokeReason.safeParse(reason)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!id.success) return fail('consentNotFound')
  if (!why.success) return fail('invalidReason')
  const { error } = await ctx.client.rpc('revoke_patient_consent', {
    p_org: ctx.org.id,
    p_consent_id: id.data,
    p_reason: why.data,
  })
  return error ? consentError(error, ctx.org.id) : { ok: true, error: null }
}

export type ConsentDetail = {
  textVersion: string
  textShown: string
  locale: string
  pagePath: string | null
  ip: string | null
  userAgent: string | null
  acceptedAtText: string
  revokedAtText: string | null
  revokeReason: string | null
}

/** O termo exatamente como o paciente viu, com versão, data, IP e navegador. */
export async function getConsentDetail(
  renderedOrgId: string,
  consentId: string,
): Promise<{ ok: true; error: null; detail: ConsentDetail } | { ok: false; error: string }> {
  const id = ConsentId.safeParse(consentId)
  const ctx = await context(renderedOrgId, 'patients.edit')
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!id.success) return fail('consentNotFound')
  const { data, error } = await ctx.client.rpc('patient_consent_detail', {
    p_org: ctx.org.id,
    p_consent_id: id.data,
  })
  if (error) return consentError(error, ctx.org.id)
  const r = data?.[0]
  if (!r) return fail('consentNotFound')
  const { locale, timezone } = ctx.org
  return {
    ok: true,
    error: null,
    detail: {
      textVersion: r.text_version,
      textShown: r.text_shown,
      locale: r.locale,
      pagePath: r.page_path,
      ip: r.ip,
      userAgent: r.user_agent,
      acceptedAtText: formatInstant(r.accepted_at, locale, timezone, 'dateTime'),
      revokedAtText: r.revoked_at
        ? formatInstant(r.revoked_at, locale, timezone, 'dateTime')
        : null,
      revokeReason: r.revoke_reason,
    },
  }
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
