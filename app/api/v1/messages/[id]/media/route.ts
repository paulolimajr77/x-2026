// A mídia guardada de uma mensagem, para quem vê a conversa (2.1r). A clínica é a ATIVA da sessão
// (`?org` só é comparado); quem decide se a mensagem aparece é a RLS. Ver lib/messaging/media/serve.ts.
import { serveMedia } from '@/lib/messaging/media/serve'
import { guardNoticeRoute, NO_STORE, refuse } from '@/lib/notifications/route-guard'
import { openObject } from '@/lib/storage/objects'
import { getActiveOrg } from '@/lib/tenancy/active-org'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params
  if (!UUID.test(id)) return refuse('not_found', 404)
  const guard = await guardNoticeRoute(request)
  if (guard instanceof Response) return guard
  const org = await getActiveOrg()
  if (!org) return refuse('no_clinic', 404)
  const reply = await serveMedia({
    db: guard.db,
    organizationId: guard.orgId,
    timezone: org.timezone,
    messageId: id,
    range: request.headers.get('range'),
    download: new URL(request.url).searchParams.get('baixar') === '1',
    open: openObject,
  })
  if (reply instanceof Response) return reply
  return Response.json({ error: reply.error }, { status: reply.status, headers: NO_STORE })
}
