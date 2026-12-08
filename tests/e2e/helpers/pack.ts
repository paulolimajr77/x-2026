// Pack do serviço para semear venda de pacote por SQL (1.33): o banco só aceita a venda com um pack
// ativo do mesmo serviço, quantidade = sessões, total = valor do pack, sem desconto e unidade =
// floor(total / sessões). Sessões de 2 a 999.
import { db } from './db'

export async function addPack(
  orgId: string,
  serviceId: string,
  sessions: number,
  totalCents: number,
): Promise<string> {
  const [pack] = await db<{ id: string }>(
    `insert into public.service_packs (organization_id, service_id, sessions, total_cents)
     values ($1, $2, $3, $4) returning id`,
    [orgId, serviceId, sessions, totalCents],
  )
  return pack.id
}
