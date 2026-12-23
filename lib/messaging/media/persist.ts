// Guarda uma mídia recebida (job `media_persist`). Lógica pura: tudo que toca o mundo entra por `deps`
// (banco, servidor WAHA, Storage). A clínica é SEMPRE a da linha do job: a mensagem é lida com ela, o
// servidor do canal tem de ser dela, e o caminho no Storage nasce das linhas do banco, nunca do payload.
import { tipoCanonico } from '@/lib/messaging/media/tipo-canonico'
import { extFromMime, type FetchedMedia } from '@/lib/messaging/media/types'
import type { WahaMediaServer } from '@/lib/messaging/media/waha-source'
import type { JobResult } from '@/lib/queue/types'

export type MediaPersistDeps = {
  /** A mensagem DA CLÍNICA do job; null se não existir nela. */
  loadMessage(
    organizationId: string,
    messageId: string,
  ): Promise<{
    conversationId: string
    channelId: string
    storedPath: string | null
    expired: boolean
  } | null>
  /** O servidor WAHA do canal e a clínica dona do canal; null = canal sem servidor. */
  loadServer(channelId: string): Promise<(WahaMediaServer & { organizationId: string }) | null>
  fetchMedia(server: WahaMediaServer, url: string, hintMime: string | null): Promise<FetchedMedia>
  upload(path: string, bytes: Uint8Array, mime: string): Promise<boolean>
  remove(path: string): Promise<boolean>
  /** Grava o caminho (função do banco); falso = a mensagem já tinha caminho ou o banco recusou. */
  markStored(
    organizationId: string,
    messageId: string,
    path: string,
    mime: string,
    size: number,
    filename: string | null,
  ): Promise<boolean>
}

export type MediaPersistJob = {
  organizationId: string
  messageId: string
  url: string
  mime: string | null
  filename: string | null
}

const giveUp = (error: string): JobResult => ({ ok: false, error, terminal: true })

export async function persistMedia(
  deps: MediaPersistDeps,
  job: MediaPersistJob,
): Promise<JobResult> {
  const message = await deps.loadMessage(job.organizationId, job.messageId)
  // Nada a fazer: mensagem de outra clínica, já guardada ou apagada pela retenção.
  if (!message || message.storedPath || message.expired) return { ok: true }

  const server = await deps.loadServer(message.channelId)
  if (!server) return { ok: false, error: 'waha_not_configured', retryInSeconds: 300 }
  if (server.organizationId !== job.organizationId) return giveUp('channel_org_mismatch')

  let media: FetchedMedia
  try {
    media = await deps.fetchMedia(server, job.url, job.mime)
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    if (reason === 'waha_media_untrusted_host') return giveUp(reason)
    if (error instanceof Error && error.name === 'MediaTooLargeError')
      return giveUp('media_too_large')
    // Só o código curto do WAHA vai para a fila (nunca o texto da causa).
    return { ok: false, error: /^waha_media_\d{3}$/.test(reason) ? reason : 'waha_unreachable' }
  }
  if (media.buffer.byteLength === 0) return giveUp('media_empty')

  const mime = tipoCanonico(media.mime)
  const path = `${job.organizationId}/${message.conversationId}/${job.messageId}.${extFromMime(mime)}`
  if (!(await deps.upload(path, media.buffer, mime)))
    return { ok: false, error: 'storage_unavailable' }
  const written = await deps.markStored(
    job.organizationId,
    job.messageId,
    path,
    mime,
    media.buffer.byteLength,
    job.filename,
  )
  if (!written) {
    // Outra tentativa já gravou. Se foi no mesmo caminho o objeto é o mesmo (nada a apagar); se foi em
    // outro (tipo diferente), o que subiu agora é sobra.
    const now = await deps.loadMessage(job.organizationId, job.messageId)
    if (now?.storedPath !== path) await deps.remove(path)
  }
  return { ok: true }
}
