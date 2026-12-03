'use client'
import { useTranslations } from 'next-intl'
import { useState, useSyncExternalStore, useTransition } from 'react'
import { MoreMenu } from '@/components/layout/MoreMenu'
import { PageHeader } from '@/components/layout/PageHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { useViewport } from '@/hooks/use-viewport'
import { setDefaultAgendaView, type AgendaActionError } from '@/lib/agenda/actions'
import type { AgendaView } from '@/lib/agenda/range'
import type { AgendaData } from '@/lib/agenda/read'
import {
  AUTO_WEEK_MIN_WIDTH,
  effectiveView,
  gridBounds,
  periodTitle,
  visibleDays,
  type DateNames,
} from '@/lib/agenda/view'
import { DayGrid } from './day-grid'
import { MiniCalendar } from './mini-calendar'
import { MonthGrid } from './month-grid'
import { ProfessionalFilter } from './professional-filter'
import { RoomsView } from './rooms-view'
import { Toolbar } from './toolbar'
import { WeekGrid } from './week-grid'

const WIDE = `(min-width: ${AUTO_WEEK_MIN_WIDTH}px)`

function subscribeWide(onChange: () => void) {
  const list = window.matchMedia(WIDE)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

/** Nulo no servidor: sem saber a largura, a visão automática ainda não é desenhada. */
const useWide = () =>
  useSyncExternalStore<boolean | null>(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => null,
  )

type Saved = { view: AgendaView; error: AgendaActionError | null }

export function AgendaScreen({
  data,
  names,
  longDate,
  userId,
  canManageRooms,
}: {
  data: AgendaData
  names: DateNames
  /** A data escolhida por extenso. */
  longDate: string
  userId: string
  canManageRooms: boolean
}) {
  const t = useTranslations('agenda')
  const orgId = useRenderedClinic()
  const wide = useWide()
  const phone = useViewport() === 'mobile'
  const view = data.requested ?? (wide === null ? null : effectiveView(null, wide))
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [saved, setSaved] = useState<Saved | null>(null)
  const [, startSaving] = useTransition()
  // Para onde "Profissionais" volta ao sair de Salas (padrão: Dia).
  const [lastTimeView, setLastTimeView] = useState<AgendaView>('day')
  if (view && view !== 'rooms' && view !== lastTimeView) setLastTimeView(view)

  const saveDefault = (chosen: AgendaView) => {
    setSaved(null)
    startSaving(async () => {
      let error: AgendaActionError | null
      try {
        error = (await setDefaultAgendaView(orgId, userId, chosen)).error
      } catch {
        error = 'generic'
      }
      setSaved({ view: chosen, error })
    })
  }

  const header = (
    <PageHeader
      breadcrumb={t('title')}
      title={t('title')}
      subtitle={<span data-testid="agenda-date">{longDate}</span>}
      actions={
        <MoreMenu
          items={
            view
              ? [
                  {
                    key: 'default-view',
                    label: t('defaultView.label'),
                    description: t('defaultView.description'),
                    onSelect: () => saveDefault(view),
                  },
                ]
              : []
          }
        />
      }
    />
  )

  // Os dias da visão: na automática vem a semana, e o Dia usa só o da data.
  const loaded =
    data.requested === null && view === 'day'
      ? data.days.filter((d) => d.date === data.anchor)
      : data.days
  const inPeriod = new Set(loaded.map((d) => d.date))
  const all = data.appointments.filter((a) => inPeriod.has(a.day))
  const filtered = all.filter((a) => !hidden.has(a.professionalId))
  const chosen = data.professionals.filter((p) => !hidden.has(p.id))
  const byId = new Map(data.professionals.map((p) => [p.id, p]))
  const days = view ? visibleDays(view, loaded, new Set(all.map((a) => a.day))) : loaded
  const bounds = gridBounds(
    data.hours,
    all.map((a) => ({ startMin: a.startMin, endMin: a.startMin + a.durationMin })),
  )

  let grid: React.ReactNode = null
  if (view === 'month') {
    grid = (
      <MonthGrid
        days={days}
        appointments={filtered}
        anchor={data.anchor}
        today={data.today}
        professionals={chosen.length}
        names={names}
      />
    )
  } else if (view && data.professionals.length > 0 && chosen.length === 0) {
    grid = (
      <p className="border-t px-3.5 py-6 text-muted-foreground">
        {t('professionals.noneSelected')}
      </p>
    )
  } else if (view === 'rooms') {
    grid = (
      <RoomsView
        day={days[0]}
        appointments={filtered}
        rooms={data.rooms}
        bounds={bounds}
        professionals={byId}
        names={names}
        canManage={canManageRooms}
      />
    )
  } else if (view === 'day') {
    grid = (
      <DayGrid
        day={days[0]}
        appointments={filtered}
        bounds={bounds}
        columns={chosen}
        professionals={byId}
        names={names}
        single={phone}
      />
    )
  } else if (view) {
    grid = (
      <WeekGrid
        days={days}
        appointments={filtered}
        bounds={bounds}
        professionals={byId}
        names={names}
        wide={view === 'week'}
        // Em 3 dias no celular a coluna não comporta três: um cartão e o "+N".
        capMax={view === 'three_days' && phone ? 2 : 3}
      />
    )
  }

  return (
    <>
      {header}
      {saved && saved.view === view ? (
        <Alert
          variant={saved.error ? 'danger' : 'ok'}
          role={saved.error ? 'alert' : 'status'}
          className="mb-4"
          data-testid="agenda-default-saved"
        >
          {saved.error ? t(`errors.${saved.error}`) : t('defaultView.saved')}
        </Alert>
      ) : null}
      <div className="grid items-start gap-4 desk:grid-cols-[250px_minmax(0,1fr)]">
        <aside className="hidden min-w-0 flex-col gap-4 desk:flex">
          <MiniCalendar
            days={data.miniDays}
            month={data.month}
            anchor={data.anchor}
            today={data.today}
            view={view ?? 'week'}
            names={names}
          />
          <ProfessionalFilter
            professionals={data.professionals}
            hidden={hidden}
            onChange={setHidden}
          />
        </aside>
        <section
          className="min-w-0 overflow-hidden rounded-xl border bg-card"
          data-testid="agenda-panel"
          data-view={view ?? undefined}
        >
          {view ? (
            <Toolbar
              view={view}
              lastTimeView={lastTimeView}
              anchor={data.anchor}
              today={data.today}
              title={periodTitle(
                view,
                days.map((d) => d.date),
                data.anchor,
                names,
              )}
            />
          ) : (
            <div className="min-h-[420px]" aria-busy="true" />
          )}
          {grid}
        </section>
      </div>
    </>
  )
}
