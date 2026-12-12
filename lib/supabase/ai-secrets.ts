// SÓ SERVIDOR. As duas leituras de chave de IA cifrada, que o banco libera SÓ para service_role.
// Quem importa este módulo não recebe o cliente de serviço. Quem chama prova ANTES, com a sessão
// da pessoa, que ela pode (Administrador(a) da clínica ou admin da plataforma).
import 'server-only'
import type { AiProvider } from '@/lib/ai/catalog'
import { createSupabaseAdminClient } from './admin'

/** `orgId` vem da clínica ativa conferida no servidor, nunca do corpo do pedido. */
export function readAiSecret(orgId: string, provider: AiProvider) {
  return createSupabaseAdminClient().rpc('ai_credential_secret', {
    p_org: orgId,
    p_provider: provider,
  })
}

export function readPlatformAiSecret(provider: AiProvider) {
  return createSupabaseAdminClient().rpc('platform_ai_credential_secret', { p_provider: provider })
}
