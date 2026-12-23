// Job media_persist: baixa a mídia recebida do servidor WAHA do canal e a guarda no bucket privado
// conversation-media (2.1r, porte de workers/media-persist-worker.ts do Deskcomm). A clínica é a da
// linha do job; o payload leva só a mensagem e o endereço anunciado pelo WAHA (nunca seguido: ver
// lib/messaging/media/waha-source.ts).
import { z } from 'zod'
import { persistMedia, type MediaPersistDeps } from '@/lib/messaging/media/persist'
import type { JobHandler } from '@/lib/queue/types'

const payload = z.strictObject({
  message_id: z.uuid(),
  url: z.string().min(1).max(2000),
  mime: z.string().max(150).nullish(),
  filename: z.string().max(255).nullish(),
})

export function createMediaPersistHandler(
  deps: MediaPersistDeps,
): JobHandler<z.infer<typeof payload>> {
  return {
    kind: 'media_persist',
    payload,
    run: (job) =>
      persistMedia(deps, {
        organizationId: job.organizationId,
        messageId: job.payload.message_id,
        url: job.payload.url,
        mime: job.payload.mime ?? null,
        filename: job.payload.filename ?? null,
      }),
  }
}
