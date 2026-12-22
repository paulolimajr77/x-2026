// SÓ SERVIDOR. Leituras da caixa de entrada com o cliente da sessão: as regras (permissão, nome de
// paciente) valem dentro das funções do banco e da RLS.
import 'server-only'
import { todayIn } from '@/lib/dates'
import { ageInYears } from '@/lib/patients/record'
import { pickFocus } from './merge'
import { withMemberNames } from '@/lib/team/member-name'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import {
  INBOX_PAGE,
  vetoDetailOf,
  type InboxCounts,
  type InboxQuery,
  type InboxRow,
  type ThreadMessage,
} from './types'

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Conversas: falha ao ler ${what}: ${res.error.message}`)
  return res.data as T
}

/** O pedido de pessoa de cada linha, pela RLS de `conversations` (as funções não o devolvem). */
async function withHandoff<T extends { id: string }>(
  db: AppSupabaseClient,
  orgId: string,
  rows: T[],
): Promise<(T & Pick<InboxRow, 'handoff_at' | 'internal_changed_at'>)[]> {
  if (rows.length === 0) return []
  const asked = check(
    await db
      .from('conversations')
      .select('id, handoff_at, internal_changed_at')
      .eq('organization_id', orgId)
      .in(
        'id',
        rows.map((r) => r.id),
      )
      .or('handoff_at.not.is.null,internal_changed_at.not.is.null'),
    'os pedidos de pessoa',
  )
  const by = new Map(asked.map((c) => [c.id, c]))
  return rows.map((r) => ({
    ...r,
    handoff_at: by.get(r.id)?.handoff_at ?? null,
    internal_changed_at: by.get(r.id)?.internal_changed_at ?? null,
  }))
}

export async function loadList(
  db: AppSupabaseClient,
  orgId: string,
  query: InboxQuery,
  before: string | null = null,
) {
  const rows = check(
    await db.rpc('inbox_list', {
      p_org: orgId,
      p_filter: query.filter,
      p_channel_id: query.channelId ?? undefined,
      p_search: query.search,
      p_before: before ?? undefined,
      p_limit: INBOX_PAGE,
    }),
    'a lista',
  )
  return withHandoff(db, orgId, rows)
}

/** Não lidas e à espera de uma pessoa. Sem permissão (ou com falha) o menu fica sem selo. */
export async function loadInboxBadge(db: AppSupabaseClient, orgId: string) {
  const { data } = await db.rpc('inbox_badge_counts', { p_org: orgId })
  const counts = data as { unread?: number; waiting?: number } | null
  return { unread: counts?.unread ?? 0, waiting: counts?.waiting ?? 0 }
}

export async function loadCounts(
  db: AppSupabaseClient,
  orgId: string,
  channelId: string | null,
): Promise<InboxCounts> {
  const data = check(
    await db.rpc('inbox_counts', { p_org: orgId, p_channel_id: channelId ?? undefined }),
    'as contagens',
  )
  return data as InboxCounts
}

export async function loadThread(
  db: AppSupabaseClient,
  orgId: string,
  conversationId: string,
  before: string | null = null,
) {
  const rows = check(
    await db.rpc('inbox_thread', {
      p_org: orgId,
      p_conversation_id: conversationId,
      p_before: before ?? undefined,
      p_limit: INBOX_PAGE,
    }),
    'a conversa',
  )
  return rows.map((r): ThreadMessage => ({ ...r, event_detail: vetoDetailOf(r.event_detail) }))
}

export async function loadConversation(
  db: AppSupabaseClient,
  orgId: string,
  conversationId: string,
) {
  const rows = check(
    await db.rpc('inbox_conversation', { p_org: orgId, p_conversation_id: conversationId }),
    'o cabeçalho',
  )
  return (await withHandoff(db, orgId, rows.slice(0, 1)))[0] ?? null
}

export async function loadAssignees(db: AppSupabaseClient, orgId: string) {
  return check(await db.rpc('conversation_assignees', { p_org: orgId }), 'quem pode receber')
}

export type SideCandidate = {
  id: string
  name: string
  relation: 'self' | 'dependent' | 'linked'
  age: number | null
  /** Nome do titular, para "dependente de …". */
  responsibleName: string | null
}

export type SideAppointment = {
  id: string
  startsAt: string
  service: string | null
  professional: string | null
}

export type SideData = {
  candidates: SideCandidate[]
  hiddenCount: number
  appointments: SideAppointment[]
  /** Candidato mostrado no cartão (e dono dos atendimentos). */
  focusId: string | null
}

/**
 * Cartão ao lado: candidatos (2.5) com nome e idade sob a RLS de pacientes e os 3 próximos
 * atendimentos do paciente em foco (só com agenda.view).
 */
export async function loadSide(
  db: AppSupabaseClient,
  orgId: string,
  timezone: string,
  conversationId: string,
  subjectId: string | null,
  canSeeAgenda: boolean,
): Promise<SideData> {
  const data = check(
    await db.rpc('conversation_candidates', { p_org: orgId, p_conversation_id: conversationId }),
    'os candidatos',
  ) as {
    candidates: { patient_id: string; relation: SideCandidate['relation']; first_name: string }[]
    hidden_count: number
  }
  if (data.candidates.length === 0) {
    return { candidates: [], hiddenCount: data.hidden_count, appointments: [], focusId: null }
  }
  const patients = check(
    await db
      .from('patients')
      .select('id, full_name, birth_date, responsible_patient_id')
      .eq('organization_id', orgId)
      .in(
        'id',
        data.candidates.map((c) => c.patient_id),
      ),
    'os pacientes',
  )
  const byId = new Map(patients.map((p) => [p.id, p]))
  const today = todayIn(timezone)
  const candidates = data.candidates.map((c) => {
    const p = byId.get(c.patient_id)
    const holder = p?.responsible_patient_id ? byId.get(p.responsible_patient_id) : undefined
    return {
      id: c.patient_id,
      name: p?.full_name ?? c.first_name,
      relation: c.relation,
      age: p?.birth_date ? ageInYears(p.birth_date, today) : null,
      responsibleName: holder?.full_name ?? null,
    }
  })

  const focus = pickFocus(candidates, subjectId)
  let appointments: SideAppointment[] = []
  if (canSeeAgenda && focus) {
    const rows = check(
      await db
        .from('appointments')
        .select('id, starts_at, professional_user_id, services(name)')
        .eq('organization_id', orgId)
        .eq('patient_id', focus)
        .in('status', ['scheduled', 'pending_payment'])
        .gte('starts_at', new Date().toISOString())
        .order('starts_at')
        .limit(3),
      'os atendimentos',
    )
    // Sem a lista da equipe (permissão) o atendimento sai sem o nome do profissional.
    const directory = await db.rpc('org_directory', { p_org: orgId })
    const team = await withMemberNames(
      (directory.data ?? []) as { user_id: string; display_name: string | null }[],
    )
    const names = new Map(team.map((m) => [m.user_id, m.display_name]))
    appointments = rows.map((a) => ({
      id: a.id,
      startsAt: a.starts_at,
      service: a.services?.name ?? null,
      professional: names.get(a.professional_user_id) ?? null,
    }))
  }
  return { candidates, hiddenCount: data.hidden_count, appointments, focusId: focus }
}
