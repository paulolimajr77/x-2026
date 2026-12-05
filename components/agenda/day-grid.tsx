'use client'
import { useTranslations } from 'next-intl'
import type { AgendaAppointment, AgendaDay } from '@/lib/agenda/read'
import type { DateNames, Professional } from '@/lib/agenda/view'
import { TimeGrid, type Bounds, type FreeSlot } from './time-grid'
import { countActive, dayLabel } from './week-grid'

/**
 * O dia: uma coluna por profissional, sem corte. No celular, uma coluna só com todos os
 * escolhidos.
 */
export function DayGrid({
  day,
  appointments,
  bounds,
  columns,
  professionals,
  names,
  onSlot,
  onOpen,
  single,
}: {
  day: AgendaDay
  /** Só os do dia, já filtrados. */
  appointments: AgendaAppointment[]
  bounds: Bounds
  /** Os profissionais escolhidos no filtro. */
  columns: Professional[]
  professionals: ReadonlyMap<string, Professional>
  names: DateNames
  onSlot?: (slot: FreeSlot) => void
  onOpen: (id: string) => void
  single: boolean
}) {
  const t = useTranslations('agenda')
  const warning = day.holiday
    ? t('holidayNamed', { name: day.holiday })
    : day.closed
      ? t('clinicClosed')
      : null

  const merged = single || columns.length === 0
  return (
    <TimeGrid
      onSlot={onSlot}
      onOpen={onOpen}
      bounds={bounds}
      professionals={professionals}
      widths={merged ? '[--col:0px]' : '[--col:140px]'}
      columns={
        merged
          ? [
              {
                key: day.date,
                title: dayLabel(day.date, names),
                subtitle:
                  professionals.size === 1 ? [...professionals.values()][0].name : t('wholeTeam'),
                warning,
                items: appointments,
                slot: {
                  day: day.date,
                  professionalId:
                    professionals.size === 1 ? [...professionals.keys()][0] : undefined,
                },
              },
            ]
          : columns.map((p) => {
              const items = appointments.filter((a) => a.professionalId === p.id)
              return {
                key: p.id,
                title: p.name,
                subtitle: t('count', { count: countActive(items) }),
                warning,
                items,
                slot: { day: day.date, professionalId: p.id },
              }
            })
      }
    />
  )
}
