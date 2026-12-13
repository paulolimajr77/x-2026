// SÓ SERVIDOR. As duas leituras de chave de IA cifrada, que o banco libera SÓ para service_role.
// Quem importa este módulo não recebe o cliente de serviço. Quem chama prova ANTES, com a sessão
// da pessoa, que ela pode (Administrador(a) da clínica ou admin da plataforma).
import 'server-only'
import { createSupabaseAdminClient } from './admin'

/** `orgId` vem da clínica ativa conferida no servidor, nunca do corpo do pedido. */
export function readAiSecret(orgId: string, credentialId: string) {
  return createSupabaseAdminClient().rpc('ai_credential_secret', {
    p_org: orgId,
    p_id: credentialId,
  })
}

/** IA incluída: só para o admin da plataforma, que escolhe a clínica. */
export function readPlatformAiSecret(orgId: string, credentialId: string) {
  return createSupabaseAdminClient().rpc('platform_ai_credential_secret', {
    p_org: orgId,
    p_id: credentialId,
  })
}
