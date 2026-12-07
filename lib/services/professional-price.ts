// Serviço por profissional (tarefa 1.10d): quem faz o serviço e quanto custa com cada um. Puro,
// em centavos. As mesmas regras valem no banco (public.service_professionals e
// service_pack_prices): lista vazia = todos fazem; sem preço próprio = o do serviço / do pack.
import type { ServicePack } from './packs'

export type ServiceProfessionalRow = { userId: string; singlePriceCents: number | null }
export type ServicePackPriceRow = { packId: string; userId: string; totalCents: number }
export type ServiceProfessionalRows = {
  professionals: readonly ServiceProfessionalRow[]
  packPrices: readonly ServicePackPriceRow[]
}

export type ProfessionalPrice = { singlePriceCents: number; packs: ServicePack[] }

/** Preço avulso e de cada pack para o profissional. */
export function professionalPrice(
  service: { singlePriceCents: number },
  packs: readonly ServicePack[],
  rows: ServiceProfessionalRows,
  userId: string,
): ProfessionalPrice {
  const own = rows.professionals.find((p) => p.userId === userId)
  return {
    singlePriceCents: own?.singlePriceCents ?? service.singlePriceCents,
    packs: packs.map((pack) => {
      const price = rows.packPrices.find((pp) => pp.packId === pack.id && pp.userId === userId)
      return price ? { ...pack, totalCents: price.totalCents } : pack
    }),
  }
}

/** Quem pode atender o serviço, dentre os candidatos (na ordem deles). Lista vazia = todos. */
export function professionalsForService(
  rows: ServiceProfessionalRows,
  candidates: readonly string[],
): string[] {
  if (rows.professionals.length === 0) return [...candidates]
  const listed = new Set(rows.professionals.map((p) => p.userId))
  return candidates.filter((id) => listed.has(id))
}

/** O serviço tem preço próprio (avulso ou pack) para alguém: o pacote vendido fica preso. */
export function isPricedPerProfessional(rows: ServiceProfessionalRows): boolean {
  return rows.professionals.some((p) => p.singlePriceCents !== null) || rows.packPrices.length > 0
}
