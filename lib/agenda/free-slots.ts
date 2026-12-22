// Horários livres que a IA pode oferecer. Módulo puro: sem banco e sem relógio (`now` entra de fora).
// A regra da verdade é `slotIssues` (a mesma da tela): qualquer aviso tira o horário. Do Deskcomm vêm a grade
// ancorada no início da janela (nada reparte a janela), o aviso mínimo, o horizonte e o espalhamento por dia.
import { formatInstant } from '@/lib/dates'
import { isoWeekday } from '@/lib/clinic/holidays'
import { localParts } from './range'
import { slotIssues, type ProfessionalPeriod, type SlotContext } from './slots'
import { toUtc } from './time'
import { addDaysISO } from './view'

export const MAX_SLOTS = 50
export const DEFAULT_SLOTS = 24
export const MAX_DAYS = 62
export const DEFAULT_DAYS = 14
const GRID_MIN = 15
const DEFAULT_NOTICE_MIN = 120

export type PartOfDay = 'morning' | 'afternoon' | 'evening'

export type FreeSlotsInput = {
  serviceId: string
  durationMin: number
  /** Quem pode atender (já filtrado pelo serviço e, se o paciente pediu, por pessoa). */
  professionalIds: string[]
  /** Primeiro dia 'AAAA-MM-DD' no fuso da clínica. */
  fromDay: string
  days?: number
  partOfDay?: PartOfDay
  max?: number
  now: Date
  locale: string
  /** Antecedência mínima, em minutos (padrão 120). */
  noticeMin?: number
}

export type FreeSlot = { startsAt: string; label: string; professionalId: string }
export type FreeSlotsResult = { slots: FreeSlot[]; total: number; sobraram: number }

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Une faixas que se sobrepõem ou se encostam (a grade flui pela emenda). */
function merge(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1])
  const out: [number, number][] = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** Janelas do dia: horário próprio do profissional se ele tem; senão o da clínica. */
function windowsOf(ctx: SlotContext, professionalId: string, day: string): [number, number][] {
  const weekday = isoWeekday(day)
  const own: ProfessionalPeriod[] | undefined = ctx.professionalHours?.[professionalId]
  if (own) {
    return merge(
      own
        .filter((p) => p.weekday === weekday)
        .map((p) => [toMinutes(p.opens_at), toMinutes(p.closes_at)]),
    )
  }
  const clinic = ctx.hours.find((h) => h.weekday === weekday)
  if (!clinic?.is_open || !clinic.opens_at || !clinic.closes_at) return []
  return merge([[toMinutes(clinic.opens_at), toMinutes(clinic.closes_at)]])
}

export const partOf = (minutes: number): PartOfDay =>
  minutes < 12 * 60 ? 'morning' : minutes < 18 * 60 ? 'afternoon' : 'evening'

/** Pega um por dia, rodada após rodada, até o teto: a lista cobre vários dias em vez de esgotar o primeiro. */
function spread<T>(byDay: T[][], max: number): T[] {
  const picked: T[] = []
  for (let round = 0; picked.length < max; round++) {
    let any = false
    for (const day of byDay) {
      if (round < day.length) {
        any = true
        if (picked.length < max) picked.push(day[round])
      }
    }
    if (!any) break
  }
  return picked
}

export function freeSlots(input: FreeSlotsInput, ctx: SlotContext): FreeSlotsResult {
  const { durationMin, now } = input
  if (!Number.isInteger(durationMin) || durationMin < 5 || durationMin > 1440) {
    throw new RangeError('invalid_duration')
  }
  const days = input.days ?? DEFAULT_DAYS
  const max = input.max ?? DEFAULT_SLOTS
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new RangeError('invalid_window')
  if (!Number.isInteger(max) || max < 1 || max > MAX_SLOTS) throw new RangeError('invalid_max')
  // Fuso ilegível: localParts devolve NaN em vez de lançar.
  if (Number.isNaN(localParts(now, ctx.tz).minutes)) throw new RangeError('invalid_timezone')
  const earliest = now.getTime() + (input.noticeMin ?? DEFAULT_NOTICE_MIN) * 60_000

  const byDay: { startsAt: Date; professionalId: string; minutes: number }[][] = []
  let total = 0
  for (let i = 0; i < days; i++) {
    const day = addDaysISO(input.fromDay, i)
    const found: (typeof byDay)[number] = []
    for (const professionalId of input.professionalIds) {
      for (const [open, close] of windowsOf(ctx, professionalId, day)) {
        // Grade ancorada no início da janela; o atendimento tem de caber inteiro nela.
        for (let start = open; start + durationMin <= close; start += GRID_MIN) {
          if (input.partOfDay && partOf(start) !== input.partOfDay) continue
          // Hora que não existe no fuso (salto do horário de verão): toUtc recusa ou volta em outro minuto; pula.
          let startsAt: Date
          try {
            startsAt = toUtc(day, hhmm(start), ctx.tz)
          } catch {
            continue
          }
          const local = localParts(startsAt, ctx.tz)
          if (local.day !== day || local.minutes !== start) continue
          if (startsAt.getTime() < earliest) continue
          if (
            slotIssues({ startsAt, durationMin, professionalId, serviceId: input.serviceId }, ctx)
              .length > 0
          ) {
            continue
          }
          found.push({ startsAt, professionalId, minutes: start })
        }
      }
    }
    found.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    total += found.length
    if (found.length) byDay.push(found)
  }

  const slots = spread(byDay, max)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((s) => ({
      startsAt: s.startsAt.toISOString(),
      label: formatInstant(s.startsAt, input.locale, ctx.tz, 'weekdayDayMonthTime'),
      professionalId: s.professionalId,
    }))
  return { slots, total, sobraram: total - slots.length }
}
