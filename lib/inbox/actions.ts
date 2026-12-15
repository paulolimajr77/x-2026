'use server'
// Caixa de entrada (2.4a). Leituras repetidas (releitura de segurança) e escritas passam pela clínica da tela:
// trocou de clínica em outra aba, recusa. As regras valem dentro das funções do banco.
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import { loadCounts, loadList, loadThread } from './read'
import { INBOX_FILTERS, type InboxCounts, type InboxRow, type ThreadMessage } from './types'

export type InboxResult<T = object> = ({ ok: true } & T) | { ok: false; error: string }

const DB_ERRORS: Record<string, string> = {
  conversation_not_found: 'conversationNotFound',
  channel_unavailable: 'channelUnavailable',
  not_retryable: 'notRetryable',
  invalid_text: 'invalidText',
  assignment_conflict: 'assignmentConflict',
  assignee_invalid: 'assigneeInvalid',
  conversation_closed: 'conversationClosed',
  channel_not_found: 'channelNotFound',
}

const id = z.guid('generic')
const instant = z.iso.datetime({ offset: true, message: 'generic' }).nullable()
const query = z.object({
  filter: z.enum(INBOX_FILTERS, 'generic'),
  channelId: id.nullable(),
  search: z.string().max(100, 'generic'),
})

const VIEW: PermissionKey = 'ai_channels.conversations_view'
const REPLY: PermissionKey = 'ai_channels.conversations_reply'
const CONNECT: PermissionKey[] = ['ai_channels.channels_connect', 'automations.whatsapp_connect']
const SERVICE: PermissionKey = 'clinic_settings.hours_edit'

async function asClinic<I, T extends object>(
  renderedOrgId: string,
  /** Basta uma. */
  permission: PermissionKey | PermissionKey[],
  input: z.ZodSafeParseResult<I>,
  work: (data: I, db: AppSupabaseClient, org: ActiveOrg) => Promise<T>,
): Promise<InboxResult<T>> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false, error: refusal }
  if (!input.success) return { ok: false, error: 'generic' }
  const keys = [permission].flat()
  const checks = await Promise.all(keys.map((key) => checkPermission(key)))
  if (!checks.some((c) => c.allowed)) return { ok: false, error: 'forbidden' }
  const db = await createAuditedServerClient()
  if (!db) return { ok: false, error: 'forbidden' }
  try {
    return { ok: true, ...(await work(input.data, db, org)) }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const code = /^[a-z_]+$/.test(message) ? message : ''
    if (code === 'forbidden') return { ok: false, error: 'forbidden' }
    if (!DB_ERRORS[code]) logError(error, { route: 'inbox', orgId: org.id })
    return { ok: false, error: DB_ERRORS[code] ?? 'generic' }
  }
}

/** Erro do banco vira exceção com o código curto (nunca o texto do banco na tela). */
function check<T>(res: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (res.error) throw new Error(res.error.code === '42501' ? 'forbidden' : res.error.message)
  return res.data as T
}

type ListPage = { rows: InboxRow[]; counts: InboxCounts }

export async function loadInbox(
  renderedOrgId: string,
  filters: unknown,
  before: string | null = null,
): Promise<InboxResult<ListPage>> {
  const input = z.object({ filters: query, before: instant }).safeParse({ filters, before })
  return asClinic(renderedOrgId, VIEW, input, async (data, db, org) => {
    const [rows, counts] = await Promise.all([
      loadList(db, org.id, data.filters, data.before),
      loadCounts(db, org.id, data.filters.channelId),
    ])
    return { rows, counts }
  })
}

export async function pollInbox(
  renderedOrgId: string,
  since: string | null,
): Promise<InboxResult<{ changed: { id: string; at: string }[]; serverNow: string }>> {
  const input = instant.safeParse(since)
  return asClinic(renderedOrgId, VIEW, input, async (from, db, org) => {
    const rows = check(
      await db.rpc('inbox_changes', { p_org: org.id, p_since: from ?? new Date().toISOString() }),
    )
    return {
      changed: rows.flatMap((r) =>
        r.conversation_id ? [{ id: r.conversation_id, at: r.updated_at }] : [],
      ),
      serverNow: rows[0]?.server_now ?? new Date().toISOString(),
    }
  })
}

export async function loadOlderMessages(
  renderedOrgId: string,
  conversationId: string,
  before: string | null,
): Promise<InboxResult<{ messages: ThreadMessage[] }>> {
  const input = z
    .object({ conversationId: id, before: instant })
    .safeParse({ conversationId, before })
  return asClinic(renderedOrgId, VIEW, input, async (data, db, org) => ({
    messages: await loadThread(db, org.id, data.conversationId, data.before),
  }))
}

export async function replyInConversation(
  renderedOrgId: string,
  conversationId: string,
  text: string,
  key: string,
): Promise<InboxResult> {
  const input = z
    .object({
      conversationId: id,
      text: z.string().trim().min(1, 'generic').max(4096, 'generic'),
      key: z.guid('generic'),
    })
    .safeParse({ conversationId, text, key })
  return asClinic(renderedOrgId, REPLY, input, async (data, db, org) => {
    check(
      await db.rpc('reply_in_conversation', {
        p_org: org.id,
        p_conversation_id: data.conversationId,
        p_text: data.text,
        p_idempotency_key: data.key,
      }),
    )
    return {}
  })
}

export async function retryMessage(renderedOrgId: string, messageId: string): Promise<InboxResult> {
  const input = id.safeParse(messageId)
  return asClinic(renderedOrgId, REPLY, input, async (message, db, org) => {
    check(await db.rpc('retry_message', { p_org: org.id, p_message_id: message }))
    return {}
  })
}

export async function markConversationRead(
  renderedOrgId: string,
  conversationId: string,
  seen: string | null = null,
): Promise<InboxResult> {
  const input = z.object({ conversation: id, seen: instant }).safeParse({
    conversation: conversationId,
    seen,
  })
  return asClinic(renderedOrgId, VIEW, input, async (data, db, org) => {
    check(
      await db.rpc('mark_conversation_read', {
        p_org: org.id,
        p_conversation_id: data.conversation,
        p_seen: data.seen ?? undefined,
      }),
    )
    return {}
  })
}

export async function assignConversation(
  renderedOrgId: string,
  conversationId: string,
  userId: string | null,
  /** O responsável que a tela mostrava: mudou nesse meio tempo, recusa. */
  expected: string | null,
): Promise<InboxResult> {
  const input = z
    .object({ conversationId: id, userId: id.nullable(), expected: id.nullable() })
    .safeParse({ conversationId, userId, expected })
  return asClinic(renderedOrgId, REPLY, input, async (data, db, org) => {
    check(
      await db.rpc('assign_conversation', {
        p_org: org.id,
        p_conversation_id: data.conversationId,
        // Nulo = soltar / estava livre (o tipo gerado não diz).
        p_user_id: data.userId as string,
        p_expected: data.expected as string,
      }),
    )
    return {}
  })
}

export async function pauseAi(
  renderedOrgId: string,
  conversationId: string,
  minutes: 30 | 120 | null,
): Promise<InboxResult> {
  const input = z
    .object({ conversationId: id, minutes: z.literal([30, 120], 'generic').nullable() })
    .safeParse({ conversationId, minutes })
  return asClinic(renderedOrgId, REPLY, input, async (data, db, org) => {
    check(
      await db.rpc('set_ai_pause', {
        p_org: org.id,
        p_conversation_id: data.conversationId,
        // Nulo = até devolver (o tipo gerado não diz).
        p_minutes: data.minutes as number,
      }),
    )
    return {}
  })
}

export async function resumeAi(
  renderedOrgId: string,
  conversationId: string,
): Promise<InboxResult> {
  const input = id.safeParse(conversationId)
  return asClinic(renderedOrgId, REPLY, input, async (conversation, db, org) => {
    check(await db.rpc('resume_ai', { p_org: org.id, p_conversation_id: conversation }))
    return {}
  })
}

/** Marca ou desmarca o contato da conversa como interno (a IA nunca responde a ele). */
export async function setContactInternal(
  renderedOrgId: string,
  conversationId: string,
  on: boolean,
): Promise<InboxResult> {
  const input = z
    .object({ conversationId: id, on: z.boolean('generic') })
    .safeParse({ conversationId, on })
  return asClinic(renderedOrgId, REPLY, input, async (data, db, org) => {
    check(
      await db.rpc('set_contact_internal', {
        p_org: org.id,
        p_conversation: data.conversationId,
        p_on: data.on,
      }),
    )
    return {}
  })
}

export async function setConversationStatus(
  renderedOrgId: string,
  conversationId: string,
  status: 'open' | 'closed',
  resume: boolean,
): Promise<InboxResult> {
  const input = z
    .object({
      conversationId: id,
      status: z.enum(['open', 'closed'], 'generic'),
      resume: z.boolean('generic'),
    })
    .safeParse({ conversationId, status, resume })
  return asClinic(renderedOrgId, REPLY, input, async (data, db, org) => {
    check(
      await db.rpc('set_conversation_status', {
        p_org: org.id,
        p_conversation_id: data.conversationId,
        p_status: data.status,
        p_resume_ai: data.resume,
      }),
    )
    return {}
  })
}

export async function saveChannelResponsibles(
  renderedOrgId: string,
  channelId: string,
  userIds: string[],
): Promise<InboxResult> {
  const input = z
    .object({ channelId: id, userIds: z.array(id).max(200, 'generic') })
    .safeParse({ channelId, userIds })
  return asClinic(renderedOrgId, CONNECT, input, async (data, db, org) => {
    check(
      await db.rpc('set_channel_responsibles', {
        p_org: org.id,
        p_channel_id: data.channelId,
        p_user_ids: data.userIds,
      }),
    )
    return {}
  })
}

export async function saveServiceSettings(
  renderedOrgId: string,
  signTeamMessages: boolean,
  waitMinutes: number,
): Promise<InboxResult> {
  const input = z
    .object({
      sign: z.boolean('generic'),
      wait: z.number('generic').int('generic').min(0, 'generic').max(240, 'generic'),
    })
    .safeParse({ sign: signTeamMessages, wait: waitMinutes })
  return asClinic(renderedOrgId, SERVICE, input, async (data, db, org) => {
    check(
      await db.rpc('set_service_settings', {
        p_org: org.id,
        p_sign_team_messages: data.sign,
        p_team_send_wait_minutes: data.wait,
      }),
    )
    return {}
  })
}
