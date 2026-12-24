// SÓ SERVIDOR. Entrega a mídia guardada de uma mensagem a quem vê a conversa (2.1r). Não há link do
// Storage para o navegador: o Storage fica na rede interna, então os bytes passam pelo app, e a
// permissão é conferida a CADA pedido (a RLS de `messages` diz quem vê a conversa). Porte da rota
// `messages/[id]/media` do Deskcomm: cabeçalhos pela lista de tipos que abrem na aba, nome do download,
// 410 para mídia apagada pela retenção, nunca buscar de novo no provedor.
import { cabecalhoDeDownload } from '@/lib/messaging/media/download-com-nome'
import { cabecalhosDoArquivo } from '@/lib/messaging/media/midia-no-navegador'
import { nomeParaBaixar } from '@/lib/messaging/media/nome-para-baixar'
import { MEDIA_BUCKET } from '@/lib/messaging/media/types'
import { isMediaPathInOrganization } from '@/lib/messaging/media/upload-validation'
import type { openObject } from '@/lib/storage/objects'
import type { AppSupabaseClient } from '@/lib/supabase/types'

type Reply = { status: number; error: string }
const refuse = (status: number, error: string): Reply => ({ status, error })

export type ServeInput = {
  /** Cliente da SESSÃO (nunca service_role): a RLS decide se a mensagem é visível. */
  db: Pick<AppSupabaseClient, 'from'>
  organizationId: string
  timezone: string
  messageId: string
  range: string | null
  /** `?baixar=1`: o botão "Baixar" pede o arquivo como download mesmo de tipo que abre na aba. */
  download: boolean
  open: typeof openObject
}

export async function serveMedia(i: ServeInput): Promise<Response | Reply> {
  const { data: msg, error } = await i.db
    .from('messages')
    .select(
      'id, media_storage_path, media_mime, media_filename, media_expired_at, sent_at, created_at',
    )
    .eq('id', i.messageId)
    .eq('organization_id', i.organizationId)
    .maybeSingle()
  if (error) return refuse(502, 'unavailable')
  // Outra clínica, sem permissão ou inexistente: a mesma resposta (não diz qual).
  if (!msg) return refuse(404, 'not_found')
  if (msg.media_expired_at) return refuse(410, 'expired')
  const path = msg.media_storage_path
  if (!path) return refuse(404, 'media_pending')
  if (!isMediaPathInOrganization(path, i.organizationId)) return refuse(404, 'not_found')

  const object = await i.open(MEDIA_BUCKET, path, i.range)
  if (!object.ok) return refuse(object.error === 'file_missing' ? 404 : 502, object.error)
  const upstream = object.response

  const headers = new Headers(cabecalhosDoArquivo(msg.media_mime))
  if (i.download) {
    const name = nomeParaBaixar(
      {
        id: msg.id,
        nomeOriginal: msg.media_filename,
        media_mime: msg.media_mime,
        media_storage_path: path,
        sent_at: msg.sent_at ?? msg.created_at,
      },
      i.timezone,
    )
    headers.set('Content-Disposition', cabecalhoDeDownload(name))
  }
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const value = upstream.headers.get(h)
    if (value) headers.set(h, value)
  }
  headers.set('x-content-type-options', 'nosniff')
  headers.set('cache-control', 'private, no-cache')
  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers })
}
