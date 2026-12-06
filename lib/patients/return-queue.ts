// Esqueleto (Parte A, vermelho): parâmetros e agrupamentos da tela "Precisam de retorno".
import type { ReturnBucket } from './return'

export const RETURN_VIEWS = ['queue', 'board'] as const
export type ReturnView = (typeof RETURN_VIEWS)[number]

export const RETURN_CHIPS = ['queue', '90_plus', '60_90', '30_60', '0_30', 'inactive'] as const
export type ReturnChip = (typeof RETURN_CHIPS)[number]

export type ReturnParams = {
  view: ReturnView
  chip: ReturnChip
  q: string
  professional: string | null
}

export type ContactLabel = { kind: 'none' } | { kind: 'today' } | { kind: 'days'; days: number }

export function parseReturnParams(
  raw: Record<string, string | string[] | undefined>,
): ReturnParams {
  throw new Error(`not_implemented:${Object.keys(raw).length}`)
}

export function groupReturnRows<T extends { has_future_appointment: boolean }>(
  rows: readonly T[],
): { scheduled: T[]; needContact: T[] } {
  throw new Error(`not_implemented:${rows.length}`)
}

export function filterReturnRows<T extends { bucket: ReturnBucket | null }>(
  rows: readonly T[],
  chip: ReturnChip,
): T[] {
  throw new Error(`not_implemented:${rows.length}:${chip}`)
}

export function contactLabel(lastContactAt: string | null, now: Date, tz: string): ContactLabel {
  throw new Error(`not_implemented:${String(lastContactAt)}:${now.getTime()}:${tz}`)
}

export function isValidNextContact(day: string, todayISO: string): boolean {
  throw new Error(`not_implemented:${day}:${todayISO}`)
}
