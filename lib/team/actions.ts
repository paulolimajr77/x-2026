'use server'
// Ações de servidor da equipe (doc 12 §30). Cada ação: confere a clínica ativa e se quem pede é
// o Administrador(a) dela (a chave team_manage não vale mais), valida com zod e chama as funções
// team_* do banco, que conferem o Administrador, o limite de usuários e o perfil DE NOVO. A clínica vem de getOrgForWrite() (a
// ativa; o id da tela só é comparado), nunca do formulário. O e-mail sai pelo app (Resend) com link para /auth/accept; o Auth só gera o link.
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { signedAcceptUrl } from '@/lib/auth/signed-link'
import type { ActiveOrg } from '@/lib/auth/guards'
import { canonicalOrigin } from '@/lib/auth/origin'
import { sendEmail } from '@/lib/email/send'
import { addedToClinicEmail, inviteEmail } from '@/lib/email/templates'
import { logError } from '@/lib/observability/log-error'
import { isClinicAdmin } from '@/lib/roles/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { readInviteKind } from '@/lib/team/invite-kind'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import {
  INITIAL_TEAM_STATE,
  inviteLinkType,
  inviteSchema,
  mapTeamDbError,
  memberEditSchema,
  professionalInfoSchema,
  type TeamFormState,
} from './schema'

const PATH = '/configuracoes/equipe'

const fail = (error: string, fieldErrors: Record<string, string> = {}): TeamFormState => ({
  status: 'error',
  error,
  fieldErrors,
})
const ok = (status: 'sent' | 'saved'): TeamFormState => ({ ...INITIAL_TEAM_STATE, status })

const text = (fd: FormData, name: string) => {
  const v = fd.get(name)
  return typeof v === 'string' ? v : ''
}

async function context({ org, refusal }: OrgForWrite) {
  if (!org) return { refusal }
  const denied = { refusal: 'forbidden' as const }
  const client = await createAuditedServerClient()
  if (!client || !(await isClinicAdmin(client, org.id))) return denied
  return { refusal: null, org, client }
}

function dbFailure(error: { message: string }, orgId: string, field?: string): TeamFormState {
  const key = mapTeamDbError(error)
  if (key === 'generic') logError(error, { route: 'team', orgId })
  return field && key !== 'generic' && key !== 'forbidden'
    ? fail('invalidValue', { [field]: key })
    : fail(key)
}

type LinkResult = { ok: true; url: string } | { ok: false; error: string }

/**
 * Pede ao Auth o link do convite (cria a conta nova, sem mandar e-mail) ou de entrada
 * (conta que já tem senha). Antes, o limite de 3 pedidos por e-mail por hora (no banco).
 */
async function issueLink(
  email: string,
  kind: 'new_user' | 'existing_user',
  orgId: string,
): Promise<LinkResult> {
  const type = inviteLinkType(kind)
  const admin = createSupabaseAdminClient()
  const { data: allowed } = await admin.rpc('allow_email_request', {
    p_email_sha256: createHash('sha256').update(email.toLowerCase()).digest('hex'),
    p_kind: type,
  })
  if (allowed !== true) return { ok: false, error: 'rateLimited' }

  const { data, error } = await admin.auth.admin.generateLink({ type, email })
  const tokenHash = data?.properties?.hashed_token
  if (error || !tokenHash) {
    return { ok: false, error: error?.code === 'email_exists' ? 'userExists' : 'inviteFailed' }
  }
  return {
    ok: true,
    // Entrada (magiclink) assinada com 24 h: divide o token com a troca de senha (1.32-F).
    url: signedAcceptUrl(canonicalOrigin(), tokenHash, type, orgId),
  }
}

async function sendInvite(
  org: ActiveOrg,
  email: string,
  kind: 'new_user' | 'existing_user',
  url: string,
  message: string | null,
): Promise<TeamFormState> {
  const input = {
    locale: org.locale,
    clinicName: org.name,
    actionUrl: url,
    personalMessage: message ?? undefined,
  }
  const sent = await sendEmail({
    to: email,
    ...(kind === 'new_user' ? inviteEmail(input) : addedToClinicEmail(input)),
  })
  if (sent.ok) return ok('sent')
  // O vínculo já existe ("Convidado"): a tela oferece "Reenviar convite".
  return fail(sent.error === 'not_configured' ? 'emailNotConfigured' : 'emailFailed')
}

export async function inviteMember(
  renderedOrgId: string,
  _: TeamFormState,
  fd: FormData,
): Promise<TeamFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  const parsed = inviteSchema.safeParse({
    email: text(fd, 'email'),
    jobTitle: text(fd, 'jobTitle'),
    roleId: text(fd, 'roleId'),
    collaboratorType: text(fd, 'collaboratorType'),
    message: text(fd, 'message'),
  })
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? '')
      if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message
    }
    return fail('invalidValue', fieldErrors)
  }
  const { org, client } = ctx
  const v = parsed.data

  // 1. O banco diz se dá (limite, já é da equipe). Se a conta existe, só o servidor descobre
  // (1.32-D: a API não revela mais).
  const check = await client.rpc('team_check_invite', { p_org: org.id, p_email: v.email })
  if (check.error)
    return dbFailure(
      check.error,
      org.id,
      check.error.message === 'already_member' ? 'email' : undefined,
    )
  const kind = await readInviteKind(createSupabaseAdminClient(), org.id, v.email)
  if (!kind) return fail('inviteFailed')

  // 2. Link do Auth (cria a conta nova, se for o caso).
  const link = await issueLink(v.email, kind, org.id)
  if (!link.ok) return fail(link.error)

  // 3. O vínculo "convidado": o banco acha o usuário pelo e-mail (o uuid nunca vem do cliente)
  // e trava o limite DE NOVO, com a clínica travada.
  const added = await client.rpc('team_add_invited', {
    p_org: org.id,
    p_email: v.email,
    p_role_id: v.roleId,
    p_collaborator_type: v.collaboratorType,
    p_job_title: v.jobTitle,
    p_message: v.message,
  })
  if (added.error) {
    // A lista de perfis pode ter mudado em outra aba: a tela volta a lê-la.
    revalidatePath(PATH)
    return dbFailure(added.error, org.id)
  }
  // null = o banco não achou a conta (sem erro, para a tentativa contar no limite).
  if (!added.data) return fail('inviteFailed')
  revalidatePath(PATH)

  // 4. O e-mail. Se falhar, o vínculo já existe e a tela oferece "Reenviar convite".
  return sendInvite(org, v.email, kind, link.url, v.message)
}

export async function resendInvite(
  renderedOrgId: string,
  membershipId: string,
): Promise<TeamFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!z.uuid().safeParse(membershipId).success) return fail('forbidden')
  const { org, client } = ctx
  const target = await client.rpc('team_invite_target', {
    p_org: org.id,
    p_membership_id: membershipId,
  })
  if (target.error) return dbFailure(target.error, org.id)
  const row = (target.data as { email: string; message: string | null }[])?.[0]
  if (!row) return fail('notInvited')
  const kind = await readInviteKind(createSupabaseAdminClient(), org.id, row.email)
  if (!kind) return fail('inviteFailed')

  const link = await issueLink(row.email, kind, org.id)
  if (!link.ok) return fail(link.error)
  const result = await sendInvite(org, row.email, kind, link.url, row.message)
  if (result.status === 'sent') {
    await client.rpc('team_touch_invite', { p_org: org.id, p_membership_id: membershipId })
    revalidatePath(PATH)
  }
  return result
}

export async function cancelInvite(
  renderedOrgId: string,
  membershipId: string,
): Promise<TeamFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!z.uuid().safeParse(membershipId).success) return fail('forbidden')
  const { error } = await ctx.client.rpc('team_cancel_invite', {
    p_org: ctx.org.id,
    p_membership_id: membershipId,
  })
  if (error) return dbFailure(error, ctx.org.id)
  revalidatePath(PATH)
  return ok('saved')
}

export async function setMemberStatus(
  renderedOrgId: string,
  membershipId: string,
  status: 'active' | 'inactive',
): Promise<TeamFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  const parsed = z
    .object({ membershipId: z.uuid(), status: z.enum(['active', 'inactive']) })
    .safeParse({ membershipId, status })
  if (!parsed.success) {
    return fail('forbidden')
  }
  const { error } = await ctx.client.rpc('team_set_status', {
    p_org: ctx.org.id,
    p_membership_id: membershipId,
    p_status: status,
  })
  if (error) return dbFailure(error, ctx.org.id)
  revalidatePath(PATH)
  return ok('saved')
}

export async function updateMember(
  renderedOrgId: string,
  membershipId: string,
  _: TeamFormState,
  fd: FormData,
): Promise<TeamFormState> {
  const ctx = await context(await getOrgForWrite(renderedOrgId))
  if (ctx.refusal !== null) return fail(ctx.refusal)
  if (!z.uuid().safeParse(membershipId).success) return fail('forbidden')
  const parsed = memberEditSchema.safeParse({
    jobTitle: text(fd, 'jobTitle'),
    roleId: text(fd, 'roleId'),
    collaboratorType: text(fd, 'collaboratorType'),
  })
  const info = professionalInfoSchema.safeParse({
    council: text(fd, 'council'),
    councilNumber: text(fd, 'councilNumber'),
    specialty: text(fd, 'specialty'),
    agendaColor: text(fd, 'agendaColor'),
  })
  if (!parsed.success || !info.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of [...(parsed.error?.issues ?? []), ...(info.error?.issues ?? [])]) {
      const name = String(issue.path[0] ?? '')
      if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message
    }
    return fail('invalidValue', fieldErrors)
  }
  // Os dados profissionais vão primeiro, para não se perder o que a pessoa digitou se a
  // segunda chamada for recusada. As duas conferem que quem chama é o Administrador(a).
  const professional = await ctx.client.rpc('team_set_professional_info', {
    p_org: ctx.org.id,
    p_membership_id: membershipId,
    p_council: info.data.council,
    p_council_number: info.data.councilNumber,
    p_specialty: info.data.specialty,
    p_agenda_color: info.data.agendaColor,
  })
  if (professional.error) return dbFailure(professional.error, ctx.org.id)
  const { error } = await ctx.client.rpc('team_update_member', {
    p_org: ctx.org.id,
    p_membership_id: membershipId,
    p_role_id: parsed.data.roleId,
    p_collaborator_type: parsed.data.collaboratorType,
    p_job_title: parsed.data.jobTitle,
  })
  revalidatePath(PATH)
  if (error) return dbFailure(error, ctx.org.id)
  return ok('saved')
}
