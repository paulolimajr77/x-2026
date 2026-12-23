// SÓ O WORKER. Liga o job media_persist ao banco, ao servidor WAHA do canal e ao Storage. Mora à parte
// de deps.ts para não crescer o arquivo comum; usa o mesmo cliente de serviço.
import { loadWahaRuntime } from '@/lib/supabase/waha-admin'
import { type MediaPersistDeps } from '@/lib/messaging/media/persist'
import { fetchWahaMedia } from '@/lib/messaging/media/waha-source'
import { deleteObject, uploadObject } from '@/lib/storage/objects'
import type { AppSupabaseClient } from '@/lib/supabase/types'

export const MEDIA_BUCKET = 'conversation-media'

function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error('worker_db_error')
  return res.data
}

export function createMediaPersistDeps(client: AppSupabaseClient): MediaPersistDeps {
  return {
    async loadMessage(organizationId, messageId) {
      const message = check(
        await client
          .from('messages')
          .select('conversation_id, media_storage_path, media_expired_at')
          .eq('id', messageId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
      )
      if (!message) return null
      const conversation = check(
        await client
          .from('conversations')
          .select('channel_id')
          .eq('id', message.conversation_id)
          .eq('organization_id', organizationId)
          .maybeSingle(),
      )
      if (!conversation) return null
      return {
        conversationId: message.conversation_id,
        channelId: conversation.channel_id,
        storedPath: message.media_storage_path,
        expired: message.media_expired_at !== null,
      }
    },
    loadServer: (channelId) => loadWahaRuntime(channelId, 15_000),
    fetchMedia: (server, url, hintMime) => fetchWahaMedia(server, url, hintMime),
    // O caminho é fixo por mensagem: regravar numa nova tentativa é seguro.
    upload: (path, bytes, mime) => uploadObject(MEDIA_BUCKET, path, bytes, mime, { upsert: true }),
    remove: (path) => deleteObject(MEDIA_BUCKET, path),
    async markStored(organizationId, messageId, path, mime, size, filename) {
      return (
        check(
          await client.rpc('message_media_stored', {
            p_org: organizationId,
            p_message: messageId,
            p_path: path,
            p_mime: mime,
            p_size: size,
            p_filename: filename ?? undefined,
          }),
        ) === true
      )
    },
  }
}
