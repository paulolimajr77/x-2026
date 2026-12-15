// SÓ SERVIDOR. callModel com o cliente service_role, que não sai daqui: quem importa só chama.
// `organizationId` vem SEMPRE de quem já conferiu a sessão (ou da linha do job), nunca do corpo da
// requisição: este cliente atravessa clínicas.
import 'server-only'
import { callModel, type CallRequest } from '@/lib/ai/call'
import { embedText, type EmbedFailure } from '@/lib/ai/embed'
import { resolveFamily } from '@/lib/knowledge/embedding-key'
import { createSupabaseAdminClient } from './admin'

export const callModelAsServer = (req: CallRequest) => callModel(createSupabaseAdminClient(), req)

/**
 * Embedding da pergunta do "Testar busca" (2.12c), com a família gravada da clínica e a reserva e o
 * registro do medidor. `unpinned` = nada foi indexado ainda (não há o que buscar).
 */
export async function embedQuestionAsServer(
  organizationId: string,
  text: string,
): Promise<
  | { ok: true; embedding: number[]; model: string }
  | { ok: false; reason: EmbedFailure | 'unpinned' }
> {
  const db = createSupabaseAdminClient()
  const family = await resolveFamily(db, organizationId, 'kb_search')
  if (!family.ok)
    return { ok: false, reason: family.reason === 'unpinned' ? 'unpinned' : family.reason }
  return embedText(db, { organizationId, family: family.family, text, purpose: 'kb_search' })
}
