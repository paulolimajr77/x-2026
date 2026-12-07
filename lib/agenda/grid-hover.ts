// Contas do quadro "+ Agendar" que segue o mouse na grade. Módulo puro: mesma medida do clique no
// fundo da coluna, para o quadro prometer exatamente o horário que o clique agenda.
import { isoWeekday, type BusinessHours } from '@/lib/clinic/holidays'

/** Medidas do desenho: 64 px por hora, linhas de 30 em 30 minutos. */
export const PX_PER_MIN = 64 / 60
export const SLOT = 30

export type Bounds = { startMin: number; endMin: number }

/** O minuto em passos de 30 que cai sob o mouse, contado do topo da coluna. */
export function slotMinuteAt(bounds: Bounds, offsetPx: number): number {
  return Math.max(0, Math.floor((bounds.startMin + offsetPx / PX_PER_MIN) / SLOT) * SLOT)
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** Expediente do dia em minutos; nulo = dia sem horário de funcionamento. */
export function dayOpenRange(
  date: string,
  hours: BusinessHours[],
): { startMin: number; endMin: number } | null {
  const row = hours.find((h) => h.weekday === isoWeekday(date))
  if (!row?.is_open || !row.opens_at || !row.closes_at) return null
  return { startMin: minutesOf(row.opens_at), endMin: minutesOf(row.closes_at) }
}

/** Cores do quadro: com aviso fica cinza (fundo, borda e texto); sem aviso, a cor da clínica. */
export function hoverTone(warning: 'holiday' | 'outside' | null): string {
  return warning
    ? 'border-muted-foreground bg-muted text-muted-foreground'
    : 'border-brand bg-card/85 text-primary-ink'
}

/** Por que o quadro sai em cinza: feriado, fora do horário de funcionamento ou nada. */
export function slotWarning(
  column: { holiday?: boolean; open?: { startMin: number; endMin: number } | null },
  startMin: number,
): 'holiday' | 'outside' | null {
  if (column.holiday) return 'holiday'
  if (!column.open) return 'outside'
  return startMin < column.open.startMin || startMin + SLOT > column.open.endMin ? 'outside' : null
}
