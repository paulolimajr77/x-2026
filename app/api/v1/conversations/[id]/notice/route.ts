// Esta pessoa é avisada desta conversa, e o que o aviso mostra (2.4n; Deskcomm ER-86 e ER-87). A
// decisão é do servidor: a regra de quem recebe depende de agente, horário e responsáveis que a
// pessoa nem pode ler. Conversa que ela não vê = 404. `?at=` é a hora da mensagem: mais de 2
// minutos no relógio do servidor não avisa (reentrega atrasada), e o relógio do computador não conta.
import { z } from 'zod'
import type { NoticeData } from '@/lib/notifications/notice'
import { decideNotice, type NoticeFacts } from '@/lib/notifications/recipients'
import { isFreshNotice } from '@/lib/notifications/policy'
import { truncateNoticeBody } from '@/lib/notifications/notice-body'
import { guardNoticeRoute, NO_STORE, refuse } from '@/lib/notifications/route-guard'
import { parseLockScreen } from '@/lib/notifications/lock-screen'
import { formatPhone } from '@/lib/patients/phone'

export const dynamic = 'force-dynamic'

const params = z.object({ id: z.uuid() })
const soundId = z.uuid()

/** As opções da clínica; valor estranho cai no padrão de fábrica (nada fora do app, cor ligada). */
function readOptions(options: NoticeFacts['options']) {
  const sound = soundId.safeParse(options?.soundId)
  return {
    lockScreen: parseLockScreen(options?.lockScreen),
    color: options?.channelColor !== false,
    soundUrl: sound.success ? `/api/v1/settings/sounds/handoff?v=${sound.data}` : null,
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardNoticeRoute(request)
  if (guard instanceof Response) return guard
  const id = params.safeParse(await context.params)
  if (!id.success) return refuse('not_found', 404)

  const { data, error } = await guard.db.rpc('conversation_notice_facts', {
    p_org: guard.orgId,
    p_conversation_id: id.data.id,
  })
  if (error)
    return refuse(
      error.code === '42501' ? 'forbidden' : 'unavailable',
      error.code === '42501' ? 403 : 502,
    )
  if (!data) return refuse('not_found', 404)

  // O banco monta este JSON no formato de NoticeFacts (conversation_notice_facts).
  const raw: unknown = data
  if (typeof raw !== 'object' || raw === null) return refuse('unavailable', 502)
  const facts = raw as NoticeFacts
  const at = new URL(request.url).searchParams.get('at')
  const fresh = at === null || isFreshNotice(at, facts.now)
  const name = facts.shownName?.trim() ?? ''
  const options = readOptions(facts.options)
  const body: NoticeData = {
    notify: fresh && decideNotice(facts, new Date(facts.now)),
    me: facts.me,
    title: name.startsWith('+') ? formatPhone(name) : name,
    content: facts.preview ? truncateNoticeBody(facts.preview) : null,
    kind: facts.previewKind,
    channel: 'whatsapp',
    ...options,
    assignedBy: facts.assignedBy,
    assignedAt: facts.assignedAt,
    handoffAt: facts.snapshot?.handoffAt ?? null,
    now: facts.now,
  }
  return Response.json({ data: body }, { headers: NO_STORE })
}
