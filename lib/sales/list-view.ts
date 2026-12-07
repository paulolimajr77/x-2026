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

/** Teto de linhas que o banco devolve por mês (o mesmo número de sales_month). */
export const SALES_LIST_LIMIT = 1000

const MONTH = /^(\d{4})-(\d{2})$/

/** 'AAAA-MM' de verdade: mês 01–12 e ano 2000–2100. */
export function isSalesMonth(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = MONTH.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12
}

export function parseSalesParams(
  raw: Record<string, string | string[] | undefined>,
  todayISO: string,
): SalesParams {
  const month = isSalesMonth(raw.mes) ? raw.mes : todayISO.slice(0, 7)
  const kind =
    typeof raw.tipo === 'string' && (SALES_KINDS as readonly string[]).includes(raw.tipo)
      ? (raw.tipo as SalesKind)
      : 'all'
  const card =
    typeof raw.cartao === 'string' && (SALES_CARDS as readonly string[]).includes(raw.cartao)
      ? (raw.cartao as SalesCard)
      : 'sold'
  const q = typeof raw.q === 'string' ? cleanQuery(raw.q) : ''
  return { month, kind, card, q }
}

// Busca que o banco aceita: sem caractere de controle (o byte nulo derruba a consulta), sem metade
// de par substituto (UTF-16 mal formado) e cortada em SALES_MAX_QUERY caracteres inteiros.
function cleanQuery(value: string): string {
  const kept = Array.from(value).filter((char) => {
    const code = char.codePointAt(0) ?? 0
    const control = code <= 0x1f || code === 0x7f
    const loneSurrogate = code >= 0xd800 && code <= 0xdfff
    return !control && !loneSurrogate
  })
  return Array.from(kept.join('').trim()).slice(0, SALES_MAX_QUERY).join('').trim()
}

/** A seta do mês só vale se o mês de destino ainda está no intervalo de 2000 a 2100. */
export function canShiftMonth(month: string, delta: number): boolean {
  return isSalesMonth(shiftMonth(month, delta))
}

/** Primeiro dia do mês e primeiro dia do mês seguinte, 'AAAA-MM-DD'. */
export function monthBounds(month: string): { first: string; next: string } {
  return { first: `${month}-01`, next: `${shiftMonth(month, 1)}-01` }
}

/** Mês deslocado em delta meses, atravessando o ano. */
export function shiftMonth(month: string, delta: number): string {
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5, 7)) - 1
  const total = year * 12 + index + delta
  const nextYear = Math.floor(total / 12)
  const nextMonth = total - nextYear * 12 + 1
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`
}

/**
 * Linhas do cartão escolhido, na ordem recebida. "Vendido" é a lista inteira (as canceladas
 * ficam nela, com o próprio selo); as demais nunca mostram canceladas.
 */
export function filterSales<
  T extends { status: 'cancelled' | 'paid' | 'open' | 'no_charge'; unscheduled: number },
>(rows: readonly T[], card: SalesCard): T[] {
  switch (card) {
    case 'open':
      return rows.filter((r) => r.status === 'open')
    case 'paid':
      return rows.filter((r) => r.status === 'paid')
    case 'unscheduled':
      return rows.filter((r) => r.status !== 'cancelled' && r.unscheduled > 0)
    default:
      return [...rows]
  }
}

/** As abas "Pacotes N | Planos N", sem trocar a ordem. */
export function splitByKind<T extends { kind: 'package' | 'plan' }>(
  rows: readonly T[],
): { packages: T[]; plans: T[] } {
  const packages: T[] = []
  const plans: T[] = []
  for (const row of rows) {
    if (row.kind === 'package') packages.push(row)
    else plans.push(row)
  }
  return { packages, plans }
}

/** `/vendas` com o mês e só o que difere do padrão (cartão, tipo e busca). */
export function salesHref(state: SalesParams): string {
  const parts = [`mes=${encodeURIComponent(state.month)}`]
  if (state.card !== 'sold') parts.push(`cartao=${encodeURIComponent(state.card)}`)
  if (state.kind !== 'all') parts.push(`tipo=${encodeURIComponent(state.kind)}`)
  const q = state.q.trim()
  if (q !== '') parts.push(`q=${encodeURIComponent(q)}`)
  return `/vendas?${parts.join('&')}`
}
