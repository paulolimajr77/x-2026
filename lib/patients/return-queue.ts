// Parâmetros, agrupamentos e rótulos da tela "Precisam de retorno" (tarefa 1.13). Módulo puro:
// serve à página, ao painel e aos testes. As faixas vêm de returnBucket; a conta dos dias é a
// mesma da lista de pacientes (dias civis no fuso da clínica).
import { daysSince } from './last-visit'
import type { ReturnBucket } from './return'

/** A tela da fila de retorno. */
export const RETURN_PATH = '/pacientes/retorno'

export const RETURN_VIEWS = ['queue', 'board'] as const
export type ReturnView = (typeof RETURN_VIEWS)[number]

/**
 * Ordem dos chips na tela. `queue` = 60_90 + 90_plus; `ended_package` = quem tem pacote
 * terminado (qualquer faixa); os demais são a própria faixa.
 */
export const RETURN_CHIPS = [
  'queue',
  'ended_package',
  '90_plus',
  '60_90',
  '30_60',
  '0_30',
  'inactive',
] as const
export type ReturnChip = (typeof RETURN_CHIPS)[number]

export type ReturnParams = {
  view: ReturnView
  chip: ReturnChip
  q: string
  professional: string | null
  page: number
}

/** Tamanho da página da fila (o mesmo limite que o banco aplica por padrão). */
export const RETURN_PAGE_SIZE = 50

/** Teto da página pedida na URL: evita deslocamento absurdo no banco. */
export const RETURN_MAX_PAGE = 10000

/** Teto da busca na fila: o nome cabe inteiro e a URL não cresce à toa. */
export const RETURN_QUERY_MAX = 80

// UUID v1–v5, em qualquer caixa (o retorno é sempre em minúsculas).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const single = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null

function pageOf(value: string | null): number {
  if (value === null || !/^[0-9]+$/.test(value)) return 1
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  return Math.min(Math.floor(parsed), RETURN_MAX_PAGE)
}

function isView(value: string | null): value is ReturnView {
  return value !== null && (RETURN_VIEWS as readonly string[]).includes(value)
}

function isChip(value: string | null): value is ReturnChip {
  return value !== null && (RETURN_CHIPS as readonly string[]).includes(value)
}

/**
 * O que vem da URL. Qualquer valor inválido, repetido (array) ou vazio cai no padrão de cada
 * campo; a busca é aparada e cortada em RETURN_QUERY_MAX; o profissional só vale como UUID.
 */
export function parseReturnParams(
  raw: Record<string, string | string[] | undefined>,
): ReturnParams {
  const view = single(raw.view)
  const chip = single(raw.chip)
  const q = single(raw.q)
  const professional = single(raw.professional)
  return {
    view: isView(view) ? view : 'queue',
    chip: isChip(chip) ? chip : 'queue',
    q: q === null ? '' : q.trim().slice(0, RETURN_QUERY_MAX),
    professional:
      professional !== null && UUID.test(professional) ? professional.toLowerCase() : null,
    page: pageOf(single(raw.pagina)),
  }
}

/**
 * Separa a fila por situação, mantendo a ordem recebida: "Já têm atendimento marcado" (não
 * precisam de contato agora), "Com retorno marcado" (têm data para voltar) e "Sem contato
 * marcado" (sem data para voltar). Quem já tem atendimento marcado fica só no primeiro grupo.
 */
export function groupReturnRows<
  T extends { has_future_appointment: boolean; nextContactOn: string | null },
>(rows: readonly T[]): { scheduled: T[]; withNext: T[]; noNext: T[] } {
  const scheduled: T[] = []
  const withNext: T[] = []
  const noNext: T[] = []
  for (const row of rows) {
    if (row.has_future_appointment) scheduled.push(row)
    else if (row.nextContactOn !== null) withNext.push(row)
    else noNext.push(row)
  }
  return { scheduled, withNext, noNext }
}

/** Sem acento e sem diferença de maiúsculas. */
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/**
 * Busca da fila: só números (com espaço, parênteses, traço, ponto ou +) procura no telefone;
 * qualquer outra coisa procura no nome, sem acento e sem diferença de maiúsculas.
 */
export function matchesReturnQuery(
  row: { name: string; phoneDigits: string | null },
  query: string,
): boolean {
  const q = query.trim()
  if (q === '') return true
  if (/^[0-9\s()+.-]+$/.test(q) && /[0-9]/.test(q)) {
    const digits = q.replace(/\D/g, '')
    return row.phoneDigits !== null && row.phoneDigits.includes(digits)
  }
  return fold(row.name).includes(fold(q))
}

/**
 * Endereço da página só com o que difere do padrão, na ordem view, chip, q, professional,
 * pagina. Trocar filtro, busca ou profissional volta à primeira página.
 */
export function returnHref(params: ReturnParams, patch: Partial<ReturnParams>): string {
  const next = { ...params, ...patch }
  const resetsPage =
    patch.page === undefined &&
    (patch.chip !== undefined || patch.q !== undefined || patch.professional !== undefined)
  const page = resetsPage ? 1 : next.page
  const search = new URLSearchParams()
  if (next.view !== 'queue') search.set('view', next.view)
  if (next.chip !== 'queue') search.set('chip', next.chip)
  if (next.q !== '') search.set('q', next.q)
  if (next.professional !== null) search.set('professional', next.professional)
  if (page > 1) search.set('pagina', String(page))
  const query = search.toString()
  return query === '' ? RETURN_PATH : `${RETURN_PATH}?${query}`
}

/** Tira faixa, busca e profissional e mantém a vista (Fila ou Quadro). */
export function clearReturnFiltersHref(params: ReturnParams): string {
  return returnHref(params, { chip: 'queue', q: '', professional: null })
}

/** Há algum filtro ligado além do padrão (a fila de 60 dias ou mais)? */
export function hasReturnFilters(params: ReturnParams): boolean {
  return params.chip !== 'queue' || params.q !== '' || params.professional !== null
}

/**
 * O recorte do chip: `queue` soma 60_90 e 90_plus; `ended_package` é quem tem o serviço do
 * pacote terminado; os demais são a própria faixa.
 */
export function filterReturnRows<
  T extends { bucket: ReturnBucket | null; endedPackageService: string | null },
>(rows: readonly T[], chip: ReturnChip): T[] {
  if (chip === 'queue') {
    return rows.filter((row) => row.bucket === '60_90' || row.bucket === '90_plus')
  }
  if (chip === 'ended_package') {
    return rows.filter((row) => row.endedPackageService !== null)
  }
  return rows.filter((row) => row.bucket === chip)
}

export type ContactLabel = { kind: 'none' } | { kind: 'today' } | { kind: 'days'; days: number }

/** "Sem contato", "Último contato hoje" ou "Último contato há N dias" (dias civis da clínica). */
export function contactLabel(lastContactAt: string | null, now: Date, tz: string): ContactLabel {
  if (lastContactAt === null) return { kind: 'none' }
  const days = daysSince(new Date(lastContactAt), now, tz)
  if (days === null) return { kind: 'none' }
  return days === 0 ? { kind: 'today' } : { kind: 'days', days }
}

/**
 * Próximo contato: AAAA-MM-DD, data que existe no calendário e nunca antes de hoje (hoje vale).
 * A comparação é de texto porque o formato é fixo e ordenável.
 */
export function isValidNextContact(day: string, todayISO: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const [year, month, date] = day.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, date))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== date
  ) {
    return false
  }
  return day >= todayISO
}

/**
 * O serviço do pacote terminado, para a Nova venda já abrir com ele. A fila traz o nome; o id sai
 * das vendas de pacote do paciente (nomes de serviço não são únicos na clínica).
 */
export function endedServiceId(
  sales: readonly {
    patient_id: string
    service_id: string
    services: { name: string } | null
  }[],
  patientId: string,
  serviceName: string | null,
): string | null {
  if (serviceName === null) return null
  const found = sales.find((s) => s.patient_id === patientId && s.services?.name === serviceName)
  return found?.service_id ?? null
}
