// Webhook de canal (2.1). Sem login: quem vale é o token da URL (só o hash fica no banco).
// Usa a chave de serviço (createAdminChannelDb) DE PROPÓSITO: é acesso que atravessa clínicas; a organização vem da
// linha do canal achado pelo token, nunca do corpo. Nenhum detalhe de erro volta ao chamador.
import { decryptSecret } from '@/lib/crypto/aes-gcm'
import { createAdminChannelDb } from '@/lib/supabase/channels-admin'
import { readLimitedBody } from '@/lib/channels/body'
import { handleWebhook, MAX_BODY_BYTES } from '@/lib/channels/ingest'
import { getAdapter } from '@/lib/channels/registry'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    const { token } = await params
    // Em fluxo, parando no limite: sem content-length (ou com um falso) o servidor não lê até 50 MB.
    const raw = await readLimitedBody(req, MAX_BODY_BYTES)
    if (raw === null) return new Response(null, { status: 413 })
    const out = await handleWebhook(token, req.headers, raw, {
      db: createAdminChannelDb(),
      // O WAHA entra só pela rota dele (/api/webhooks/waha), que o nginx não publica.
      getAdapter: (kind) => (kind === 'whatsapp_waha' ? undefined : getAdapter(kind)),
      decrypt: (cipher, context) =>
        decryptSecret(cipher, process.env.APP_ENCRYPTION_KEY ?? '', context),
      now: () => new Date(),
      // Os passos de depois da gravação entram nas tarefas seguintes.
      afterIngest: {},
      // Só o código e ids (nunca corpo, token ou segredo).
      onWarn: (code, details) => console.warn('channel_webhook', code, details),
    })
    return new Response(null, { status: out.status, headers: out.headers })
  } catch {
    return new Response(null, { status: 503, headers: { 'Retry-After': '5' } })
  }
}
