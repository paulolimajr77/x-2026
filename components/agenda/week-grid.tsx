'use client'
import { useTranslations } from 'next-intl'
import type { AgendaAppointment, AgendaDay } from '@/lib/agenda/read'
import { weekdayIndex, type DateNames, type Professional } from '@/lib/agenda/view'
import { TimeGrid, type Bounds } from './time-grid'

/** Quantos atendimentos contam (Desmarcado não). */
export const countActive = (items: AgendaAppointment[]) =>
  items.filter((a) => a.status !== 'cancelled').length

export const dayLabel = (date: string, names: DateNames) =>
  `${names.weekdays[weekdayIndex(date)]} ${Number(date.slice(8, 10))}`

/** Semana e 3 dias: uma coluna por dia; até 3 lado a lado e o resto no "+N". */
export function WeekGrid({
  days,
  appointments,
  bounds,
  professionals,
  names,
  wide,
  capMax,
}: {
  days: AgendaDay[]
  appointments: AgendaAppointment[]
  bounds: Bounds
  professionals: ReadonlyMap<string, Professional>
  names: DateNames
  /** Semana: no celular a grade rola dentro do cartão. */
  wide: boolean
  /** Quantos lado a lado antes do "+N". */
  capMax: number
}) {
  const t = useTranslations('agenda')
  return (
    <TimeGrid
      bounds={bounds}
      professionals={professionals}
      widths={wide ? '[--col:120px] max-tab:[--col:132px]' : '[--col:120px] max-tab:[--col:0px]'}
      columns={days.map((d) => {
        const items = appointments.filter((a) => a.day === d.date)
        const count = countActive(items)
        return {
          key: d.date,
          title: dayLabel(d.date, names),
          subtitle: count === 0 && d.closed ? t('closed') : t('count', { count }),
          warning: d.holiday ? t('holidayNamed', { name: d.holiday }) : null,
          items,
          capDay: d.date,
          capMax,
        }
      })}
    />
  )
}
