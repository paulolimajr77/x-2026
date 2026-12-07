// Parâmetros da lista de vendas (o que vem da URL), os cartões-filtro, as abas de tipo e os
// links que a tela monta. Módulo puro: serve à tela e aos testes.
//
// Decisão da lista: a venda cancelada aparece só no cartão "Vendido", marcada como cancelada;
// fora dos cartões "Em aberto", "Pagas" e "Sem agendar".

export const SALES_CARDS = ['sold', 'open', 'paid', 'unscheduled'] as const
export type SalesCard = (typeof SALES_CARDS)[number]

export const SALES_KINDS = ['all', 'package', 'plan'] as const
export type SalesKind = (typeof SALES_KINDS)[number]

export type SalesParams = { month: string; kind: SalesKind; card: SalesCard; q: string }

/** Teto da busca pedida na URL (o banco recebe no máximo isto). */
export const SALES_MAX_QUERY = 80

/** 'AAAA-MM' de verdade: mês 01–12 e ano 2000–2100. */
export function isSalesMonth(value: unknown): value is string {
  throw new Error('not_implemented')
}

export function parseSalesParams(
  raw: Record<string, string | string[] | undefined>,
  todayISO: string,
): SalesParams {
  throw new Error('not_implemented')
}

/** Primeiro dia do mês e primeiro dia do mês seguinte, 'AAAA-MM-DD'. */
export function monthBounds(month: string): { first: string; next: string } {
  throw new Error('not_implemented')
}

/** Mês deslocado em delta meses, atravessando o ano. */
export function shiftMonth(month: string, delta: number): string {
  throw new Error('not_implemented')
}

/**
 * Linhas do cartão escolhido, na ordem recebida. "Vendido" é a lista inteira (as canceladas
 * ficam nela, com o próprio selo); as demais nunca mostram canceladas.
 */
export function filterSales<
  T extends { status: 'cancelled' | 'paid' | 'open'; unscheduled: number },
>(rows: readonly T[], card: SalesCard): T[] {
  throw new Error('not_implemented')
}

/** As abas "Pacotes N | Planos N", sem trocar a ordem. */
export function splitByKind<T extends { kind: 'package' | 'plan' }>(
  rows: readonly T[],
): { packages: T[]; plans: T[] } {
  throw new Error('not_implemented')
}

/** `/vendas` com o mês e só o que difere do padrão (cartão, tipo e busca). */
export function salesHref(state: SalesParams): string {
  throw new Error('not_implemented')
}
