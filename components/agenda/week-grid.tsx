'use client'
import { useTranslations } from 'next-intl'
import type { AgendaAppointment, AgendaBlock, AgendaDay } from '@/lib/agenda/read'
import { weekdayIndex, type DateNames, type Professional } from '@/lib/agenda/view'
import { dayOpenRange } from '@/lib/agenda/grid-hover'
import { blocksOn } from '@/lib/agenda/grid-move'
import type { BusinessHours } from '@/lib/clinic/holidays'
import { TimeGrid, type Bounds, type FreeSlot, type GridActions } from './time-grid'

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
  onSlot,
  onOpen,
  blocks,
  shownProfessionals,
  wide,
  capMax,
  onlyProfessional,
  hours,
  ...actions
}: {
  days: AgendaDay[]
  /** Horário de funcionamento da clínica: o quadro avisa o que está fora dele. */
  hours: BusinessHours[]
  appointments: AgendaAppointment[]
  bounds: Bounds
  professionals: ReadonlyMap<string, Professional>
  names: DateNames
  onSlot?: (slot: FreeSlot) => void
  onOpen: (id: string) => void
  /** Semana: no celular a grade rola dentro do cartão. */
  wide: boolean
  /** Quantos lado a lado antes do "+N". */
  capMax: number
  /** O profissional, quando o filtro mostra um só. */
  onlyProfessional?: string
  blocks: AgendaBlock[]
  /** Os profissionais à vista no filtro. */
  shownProfessionals: ReadonlySet<string>
} & GridActions) {
  const t = useTranslations('agenda')
  return (
    <TimeGrid
      {...actions}
      onSlot={onSlot}
      onOpen={onOpen}
      bounds={bounds}
      professionals={professionals}
      // No celular, três cartões lado a lado precisam de 44 px de toque cada um.
      widths={wide ? '[--col:120px] max-tab:[--col:153px]' : '[--col:120px] max-tab:[--col:0px]'}
      columns={days.map((d) => {
        const items = appointments.filter((a) => a.day === d.date)
        const count = countActive(items)
        return {
          key: d.date,
          title: dayLabel(d.date, names),
          subtitle: count === 0 && d.closed ? t('closed') : t('count', { count }),
          warning: d.holiday ? t('holidayNamed', { name: d.holiday }) : null,
          items,
          blocks: blocksOn(blocks, d.date, shownProfessionals),
          holiday: Boolean(d.holiday),
          open: dayOpenRange(d.date, hours),
          // Com um profissional só à vista, o horário já é dele.
          slot: { day: d.date, professionalId: onlyProfessional },
          capDay: d.date,
          capMax,
        }
      })}
    />
  )
}
