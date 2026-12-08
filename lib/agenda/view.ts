// Regras da tela da agenda. Módulo puro (sem servidor): endereço, navegação, grade, colunas,
// filtro de profissionais e contas pequenas. Dia = 'AAAA-MM-DD' civil; minutos desde a meia-noite.
import type { BusinessHours } from '@/lib/clinic/holidays'
import { agendaColorHex } from './colors'
import { AGENDA_VIEWS, viewRange, type AgendaView } from './range'

/** A partir desta largura a visão automática é a semana; abaixo, o dia. */
export const AUTO_WEEK_MIN_WIDTH = 768

export type AgendaQuery = {
  /** Nulo = automática (depende da largura da janela). */
  view: AgendaView | null
  anchor: string
  /** Mês do mini-calendário, 'AAAA-MM'. */
  month: string
}

const YEARS = /^(19|20)\d{2}-/

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !YEARS.test(value)) return false
  try {
    viewRange('day', value, 'UTC')
    return true
  } catch {
    return false
  }
}

export const isAgendaView = (value: unknown): value is AgendaView =>
  (AGENDA_VIEWS as readonly unknown[]).includes(value)

/** O endereço da agenda; o que não for válido é ignorado. */
export function readAgendaQuery(
  params: { v?: unknown; d?: unknown; m?: unknown },
  today: string,
): AgendaQuery {
  const view = isAgendaView(params.v) ? params.v : null
  const anchor = isDay(params.d) ? params.d : today
  const month =
    typeof params.m === 'string' && isDay(`${params.m}-01`) ? params.m : anchor.slice(0, 7)
  return { view, anchor, month }
}

export function addDaysISO(day: string, amount: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + amount)).toISOString().slice(0, 10)
}

export function monthShift(month: string, amount: number): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + amount, 1)).toISOString().slice(0, 7)
}

/** A data âncora do período anterior (-1) ou seguinte (1). */
export function shiftAnchor(view: AgendaView, anchor: string, direction: -1 | 1): string {
  if (view === 'month') return `${monthShift(anchor.slice(0, 7), direction)}-01`
  const step = view === 'week' ? 7 : view === 'three_days' ? 3 : 1
  return addDaysISO(anchor, step * direction)
}

export const effectiveView = (view: AgendaView | null, wide: boolean): AgendaView =>
  view ?? (wide ? 'week' : 'day')

const SLOT = 30
const DEFAULT_BOUNDS = { startMin: 8 * 60, endMin: 18 * 60 }
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/**
 * Do menor início ao maior fim de expediente (sem horário: 08 às 18), em passos de 30 minutos.
 * Atendimento fora do expediente estica a grade, para não ficar escondido.
 */
export function gridBounds(
  hours: BusinessHours[],
  items: { startMin: number; endMin: number }[],
): { startMin: number; endMin: number } {
  const open = hours.filter((h) => h.is_open && h.opens_at && h.closes_at)
  const base = open.length
    ? {
        startMin: Math.min(...open.map((h) => minutesOf(h.opens_at!))),
        endMin: Math.max(...open.map((h) => minutesOf(h.closes_at!))),
      }
    : DEFAULT_BOUNDS
  const startMin = Math.min(base.startMin, ...items.map((i) => i.startMin))
  const endMin = Math.max(base.endMin, ...items.map((i) => i.endMin))
  return {
    startMin: Math.floor(startMin / SLOT) * SLOT,
    endMin: Math.min(24 * 60, Math.ceil(endMin / SLOT) * SLOT),
  }
}

/** Semana e 3 dias escondem o dia da semana fechado que não tem atendimento. */
export function visibleDays<T extends { date: string; closed: boolean }>(
  view: AgendaView,
  days: T[],
  withAppointments: ReadonlySet<string>,
): T[] {
  if (view !== 'week' && view !== 'three_days') return days
  const shown = days.filter((d) => !d.closed || withAppointments.has(d.date))
  return shown.length ? shown : days
}

export type DirectoryEntry = {
  user_id: string
  // Nulo para colega sem nome quando quem vê não tem "Ver equipe" (1.32-J2).
  display_name: string | null
  collaborator_type: string
  agenda_color: string
  status: string
}

export type Professional = { id: string; name: string; color: string }

/**
 * A lista do filtro: profissionais de saúde ativos, mais quem tem atendimento no período (mesmo
 * inativo ou fora do diretório). Com alcance "só os meus", só o próprio.
 */
export function professionalOptions(
  directory: DirectoryEntry[],
  withAppointments: Iterable<string>,
  viewer: { scope: 'own' | 'team'; userId: string },
  unknownName: string,
): Professional[] {
  const busy = new Set(withAppointments)
  const listed = directory
    .filter(
      (d) =>
        busy.has(d.user_id) ||
        (d.collaborator_type === 'health_professional' && d.status === 'active'),
    )
    .map((d) => ({
      id: d.user_id,
      name: d.display_name ?? unknownName,
      color: agendaColorHex(d.agenda_color),
    }))
  const known = new Set(directory.map((d) => d.user_id))
  for (const id of busy) {
    if (!known.has(id)) listed.push({ id, name: unknownName, color: agendaColorHex('slate') })
  }
  return viewer.scope === 'own' ? listed.filter((p) => p.id === viewer.userId) : listed
}

const TITLES = /^(dr|dra|prof|profa|enf|enfa)\.?$/i

/** O primeiro nome, sem o título: para o cartão estreito. */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/)
  return words.find((w) => !TITLES.test(w)) ?? words[0] ?? ''
}

/** Quanto do expediente (de cada profissional mostrado) está marcado, em %. */
export function occupancy(bookedMin: number, openMin: number, professionals: number): number {
  if (bookedMin <= 0) return 0
  const capacity = openMin * Math.max(1, professionals)
  return capacity > 0 ? Math.min(100, Math.round((bookedMin / capacity) * 100)) : 100
}

/** Lê tudo em páginas: o banco devolve no máximo `size` linhas por pedido. */
export async function collectPages<T>(
  page: (from: number, to: number) => Promise<T[]>,
  size = 1000,
): Promise<T[]> {
  const all: T[] = []
  for (let from = 0; ; from += size) {
    const rows = await page(from, from + size - 1)
    all.push(...rows)
    if (rows.length < size) return all
  }
}

export type DateNames = {
  /** Segunda a domingo. */
  weekdays: string[]
  monthsShort: string[]
  monthsLong: string[]
}

/** Dia da semana de um dia civil: 0 = segunda ... 6 = domingo. */
export const weekdayIndex = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7

const monthOf = (day: string) => Number(day.slice(5, 7)) - 1
const dayOf = (day: string) => Number(day.slice(8, 10))

/** O título do período na barra da agenda. `days` são os dias mostrados, em ordem. */
export function periodTitle(
  view: AgendaView,
  days: string[],
  anchor: string,
  names: DateNames,
): string {
  if (view === 'month') return `${names.monthsLong[monthOf(anchor)]} ${anchor.slice(0, 4)}`
  const first = days[0]
  const last = days[days.length - 1]
  const dated = (day: string) => `${dayOf(day)} ${names.monthsShort[monthOf(day)]}`
  if (first === last) return `${names.weekdays[weekdayIndex(first)]}, ${dated(first)}`
  const start = first.slice(0, 7) === last.slice(0, 7) ? String(dayOf(first)) : dated(first)
  return `${start} – ${dated(last)}`
}

/** O endereço da agenda. Sem visão = automática; sem mês = o da data. */
export function agendaHref(view: AgendaView | null, anchor: string, month?: string): string {
  const params = new URLSearchParams()
  if (view) params.set('v', view)
  params.set('d', anchor)
  if (month && month !== anchor.slice(0, 7)) params.set('m', month)
  return `/agenda?${params.toString()}`
}

/** Hora do relógio ('09:30') a partir dos minutos desde a meia-noite. */
export function clockTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`
}
