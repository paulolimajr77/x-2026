// O número do menu ao vivo: não lidas e as que esperam uma pessoa (2.4n). Quem chama é o navegador
// da casca, na rajada de eventos e na releitura de 45 s. A clínica é a ativa da sessão; sem a
// permissão de ver conversas, o banco recusa e a resposta é 403 (o número some).
import { guardNoticeRoute, NO_STORE, refuse } from '@/lib/notifications/route-guard'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const guard = await guardNoticeRoute(request)
  if (guard instanceof Response) return guard
  const { data, error } = await guard.db.rpc('inbox_badge_counts', { p_org: guard.orgId })
  if (error)
    return refuse(
      error.code === '42501' ? 'forbidden' : 'unavailable',
      error.code === '42501' ? 403 : 502,
    )
  const counts = data as { unread?: unknown; waiting?: unknown } | null
  return Response.json(
    { data: { unread: Number(counts?.unread ?? 0), waiting: Number(counts?.waiting ?? 0) } },
    { headers: NO_STORE },
  )
}
