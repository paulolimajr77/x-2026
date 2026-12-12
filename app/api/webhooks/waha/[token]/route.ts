// Webhook do WAHA (2.2): só a rede interna chega aqui (o nginx responde 404 de fora). Sem login:
// quem vale é o token da URL; a clínica vem da linha do canal, nunca do corpo.
import { createWahaAdapter } from '@/lib/channels/adapters/waha'
import { readLimitedBody } from '@/lib/channels/body'
import { handleWebhook, MAX_BODY_BYTES } from '@/lib/channels/ingest'
import { hashWebhookToken } from '@/lib/channels/token'
import { decryptSecret } from '@/lib/crypto/aes-gcm'
import { createAdminChannelDb } from '@/lib/supabase/channels-admin'
import { noteWahaWebhook, webhookContext } from '@/lib/supabase/waha-admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    const { token } = await params
    const raw = await readLimitedBody(req, MAX_BODY_BYTES)
    if (raw === null) return new Response(null, { status: 413 })
    const context = await webhookContext(hashWebhookToken(token))
    if (!context) return new Response(null, { status: 404 })
    const adapter = createWahaAdapter({ requireSignature: context.signsWebhooks })
    const out = await handleWebhook(token, req.headers, raw, {
      db: createAdminChannelDb(),
      getAdapter: (kind) => (kind === adapter.kind ? adapter : undefined),
      decrypt: (cipher, aad) => decryptSecret(cipher, process.env.APP_ENCRYPTION_KEY ?? '', aad),
      now: () => new Date(),
      afterIngest: {},
      onWarn: (code, details) => console.warn('waha_webhook', code, details),
    })
    if (out.status === 200) {
      // Só estatística do servidor: falhar aqui não devolve o evento ao WAHA.
      await noteWahaWebhook(context.channelId, req.headers.has('x-webhook-hmac')).catch(() => {
        console.warn('waha_webhook', 'note_failed', { channelId: context.channelId })
      })
    }
    return new Response(null, { status: out.status, headers: out.headers })
  } catch {
    return new Response(null, { status: 503, headers: { 'Retry-After': '5' } })
  }
}
