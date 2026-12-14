// SÓ SERVIDOR. callModel com o cliente service_role, que não sai daqui: quem importa só chama.
// `organizationId` vem SEMPRE de quem já conferiu a sessão (ou da linha do job), nunca do corpo da
// requisição: este cliente atravessa clínicas.
import 'server-only'
import { callModel, type CallRequest } from '@/lib/ai/call'
import { createSupabaseAdminClient } from './admin'

export const callModelAsServer = (req: CallRequest) => callModel(createSupabaseAdminClient(), req)
