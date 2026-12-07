'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Alert } from '@/components/ui/alert'
import { dayOpenRange } from '@/lib/agenda/grid-hover'
import type { AgendaAppointment, AgendaDay, AgendaRoom } from '@/lib/agenda/read'
import type { BusinessHours } from '@/lib/clinic/holidays'
import type { DateNames, Professional } from '@/lib/agenda/view'
import { TimeGrid, type Bounds, type FreeSlot, type GridActions } from './time-grid'
import { countActive, dayLabel } from './week-grid'

/** O dia por sala. Quem está sem sala não aparece nas colunas: a tela avisa quantos são. */
export function RoomsView({
  day,
  appointments,
  rooms,
  bounds,
  professionals,
  names,
  onSlot,
  onOpen,
  canManage,
  hours,
  ...actions
}: {
  day: AgendaDay
  /** Horário de funcionamento da clínica: o quadro avisa o que está fora dele. */
  hours: BusinessHours[]
  /** Só os do dia, já filtrados. */
  appointments: AgendaAppointment[]
  rooms: AgendaRoom[]
  bounds: Bounds
  professionals: ReadonlyMap<string, Professional>
  names: DateNames
  onSlot?: (slot: FreeSlot) => void
  onOpen: (id: string) => void
  canManage: boolean
} & GridActions) {
  const t = useTranslations('agenda')
  const withoutRoom = countActive(appointments.filter((a) => a.roomId === null))
  // Arquivada só aparece no dia em que ainda tem atendimento.
  const shown = rooms.filter((r) => !r.archived || appointments.some((a) => a.roomId === r.id))

  return (
    <>
      <p className="border-t px-3.5 py-2 font-bold" data-testid="rooms-day">
        {dayLabel(day.date, names)}
        {day.holiday ? (
          <span className="text-danger"> · {t('holidayNamed', { name: day.holiday })}</span>
        ) : day.closed ? (
          <span className="text-muted-foreground"> · {t('clinicClosed')}</span>
        ) : null}
      </p>
      {withoutRoom > 0 ? (
        <div className="px-3.5 pb-3">
          <Alert variant="warn" role="status" data-testid="rooms-without-room">
            {t('rooms.withoutRoom', { count: withoutRoom })}
          </Alert>
        </div>
      ) : null}
      {shown.length === 0 ? (
        <div className="flex flex-col items-start gap-2 border-t px-3.5 py-6">
          <p className="text-muted-foreground">{t('rooms.empty')}</p>
          {canManage ? (
            <Link
              href="/configuracoes/salas"
              className="inline-flex min-h-10 items-center font-bold text-primary-ink underline underline-offset-3 max-desk:min-h-11"
            >
              {t('rooms.manage')}
            </Link>
          ) : null}
        </div>
      ) : (
        <TimeGrid
          {...actions}
          onSlot={onSlot}
          onOpen={onOpen}
          bounds={bounds}
          professionals={professionals}
          widths="[--col:140px] max-tab:[--col:120px]"
          columns={shown.map((r) => {
            const capacity =
              r.capacity === null
                ? t('rooms.unlimited')
                : t('rooms.capacity', { count: r.capacity })
            return {
              key: r.id,
              title: r.name,
              subtitle: r.archived ? `${t('rooms.archived')} · ${capacity}` : capacity,
              items: appointments.filter((a) => a.roomId === r.id),
              holiday: Boolean(day.holiday),
              open: dayOpenRange(day.date, hours),
              slot: r.archived ? undefined : { day: day.date, roomId: r.id },
              refusal: r.archived ? ('roomArchived' as const) : undefined,
            }
          })}
        />
      )}
    </>
  )
}
