// SÓ SERVIDOR. Acesso do webhook de canal ao banco com a chave de serviço, de propósito: o webhook
// não tem sessão e a clínica vem da linha do canal (nunca do corpo). Fica aqui para a chave não
// ser entregue ao resto de lib/channels.
import 'server-only'
import { createChannelDb, type ChannelDb } from '@/lib/channels/db'
import { createSupabaseAdminClient } from './admin'

export function createAdminChannelDb(): ChannelDb {
  return createChannelDb(createSupabaseAdminClient())
}

/** O worker da fila também não tem sessão; a clínica vem da linha do job. Prazo por pedido. */
export function createWorkerClient() {
  return createSupabaseAdminClient(15_000)
}
