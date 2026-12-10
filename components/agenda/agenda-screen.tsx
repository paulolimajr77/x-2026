'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useSyncExternalStore, useTransition } from 'react'
import { MoreMenu } from '@/components/layout/MoreMenu'
import { PageHeader } from '@/components/layout/PageHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useViewport } from '@/hooks/use-viewport'
import { moveAppointment, type MoveResult } from '@/lib/agenda/edit-actions'
import { groupAppointments } from '@/lib/agenda/groups'
import { setDefaultAgendaView, type AgendaActionError } from '@/lib/agenda/view-actions'
import { blocksOn, moveTarget, type MoveTarget } from '@/lib/agenda/grid-move'
import type { AgendaView } from '@/lib/agenda/range'
import type { RescheduleChoice } from '@/lib/agenda/schema'
import type { AgendaAppointment, AgendaData } from '@/lib/agenda/read'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import {
  AUTO_WEEK_MIN_WIDTH,
  effectiveView,
  gridBounds,
  periodTitle,
  visibleDays,
  type DateNames,
} from '@/lib/agenda/view'
import { AppointmentPanel } from './appointment-panel'
import { BadgeLegend } from './badge-legend'
import { BlockPanel, type BlockPanelState } from './block-panel'
import { DayGrid } from './day-grid'
import { GroupPanel } from './group-panel'
import { MiniCalendar } from './mini-calendar'
import { MoveDialogs, type PendingMove } from './move-dialogs'
import { MonthGrid } from './month-grid'
import { ProfessionalFilter } from './professional-filter'
import { RoomsView } from './rooms-view'
import { SchedulePanel, type SchedulePrefill } from './schedule-panel'
import type { FreeSlot, GridActions } from './time-grid'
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

type Scope = 'own' | 'team' | null

export type AgendaAccess = {
  blocks: { create: Scope; edit: Scope; remove: Scope }
  /** Alcance de agenda.edit: quem pode remarcar pela grade. */
  move: Scope
}

type Saved = { view: AgendaView; error: AgendaActionError | null }

export function AgendaScreen({
  data,
  names,
  longDate,
  userId,
  canManageRooms,
  schedule,
  access,
}: {
  data: AgendaData
  names: DateNames
  /** A data escolhida por extenso. */
  longDate: string
  userId: string
  canManageRooms: boolean
  /** Nulo = quem vê a agenda não agenda. */
  schedule: ScheduleOptions | null
  access: AgendaAccess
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

  // O formulário "Agendar atendimento": nulo = fechado.
  const [scheduling, setScheduling] = useState<SchedulePrefill | null>(null)
  const [created, setCreated] = useState(false)
  // Venda aberta pelo Agendar que já marcou as sessões: quantas (0 = marcação comum).
  const [soldCount, setSoldCount] = useState(0)
  // O painel do atendimento: o id do cartão clicado.
  const [opened, setOpened] = useState<string | null>(null)
  // O painel da turma (1.18): a chave da turma clicada.
  const [openedGroup, setOpenedGroup] = useState<string | null>(null)
  // A legenda dos selos, aberta pelo menu "…".
  const [legend, setLegend] = useState(false)
  // Bloqueio: painel aberto e o aviso do que foi feito.
  const [blocking, setBlocking] = useState<BlockPanelState | null>(null)
  const [notice, setNotice] = useState<'created' | 'changed' | 'removed' | 'moved' | null>(null)
  // Quantos bloqueios a última ação atingiu: acima de um, o aviso diz o número.
  const [noticeCount, setNoticeCount] = useState(1)
  // Remarcação pela grade (teclado).
  const [moveError, setMoveError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<PendingMove | null>(null)
  const [movingNow, startMoving] = useTransition()
  // Dentro da janela do prazo, o banco pede "Quem pediu?" antes de mudar a hora (1.34).
  const [rescheduling, setRescheduling] = useState<Omit<PendingMove, 'issues'> | null>(null)
  const covers = (scope: Scope, professionalId: string) =>
    scope === 'team' || (scope === 'own' && professionalId === userId)

  // Ação nova tira os avisos da anterior: fica um de cada vez.
  const clearNotices = () => {
    setCreated(false)
    setSoldCount(0)
    setNotice(null)
    setMoveError(null)
  }

  const runMove = (
    appointment: AgendaAppointment,
    target: MoveTarget,
    confirmed: boolean,
    reschedule?: RescheduleChoice,
  ) => {
    clearNotices()
    startMoving(async () => {
      let result: MoveResult
      try {
        result = await moveAppointment(orgId, appointment.id, {
          ...target,
          seenUpdatedAt: appointment.updatedAt,
          confirmIssues: confirmed,
          reschedule,
        })
      } catch {
        result = { ok: false, error: 'generic', issues: [] }
      }
      setConfirming(result.issues.length ? { appointment, target, issues: result.issues } : null)
      const ask = result.error === 'lateRescheduleNeedsChoice'
      setRescheduling(ask ? { appointment, target } : null)
      setMoveError(ask ? null : result.error)
      if (result.ok) setNotice('moved')
    })
  }
  const move: GridActions['onMove'] = (id, slot, startMin) => {
    const appointment = data.appointments.find((a) => a.id === id)
    if (!appointment || movingNow) return
    const target = moveTarget(appointment, slot, startMin)
    if (!target) return
    // Quem só remarca os próprios não passa o atendimento para outro profissional.
    if (!covers(access.move, target.professionalId ?? appointment.professionalId)) {
      clearNotices()
      setMoveError('forbidden')
      return
    }
    runMove(appointment, target, false)
  }

  // Quem pode ser bloqueado por quem cria ou edita.
  const blockable = (scope: Scope) => data.professionals.filter((p) => covers(scope, p.id))
  const openBlock = () => {
    clearNotices()
    setBlocking({ kind: 'new', date: data.anchor })
  }
  const openExistingBlock = (id: string) => {
    const block = data.blocks.find((b) => b.id === id)
    if (!block) return
    clearNotices()
    setBlocking({ kind: 'existing', block })
  }

  const openSchedule = (prefill: SchedulePrefill) => {
    clearNotices()
    setScheduling(prefill)
  }
  const onSlot = schedule
    ? (slot: FreeSlot) =>
        openSchedule({
          date: slot.day,
          time: slot.time,
          professionalId: slot.professionalId,
          roomId: slot.roomId,
        })
    : undefined

  const header = (
    <PageHeader
      breadcrumb={t('title')}
      title={t('title')}
      subtitle={<span data-testid="agenda-date">{longDate}</span>}
      actions={
        <>
          {schedule ? (
            <Button type="button" onClick={() => openSchedule({ date: data.anchor })}>
              <Plus aria-hidden="true" />
              {t('schedule.button')}
            </Button>
          ) : null}
          <MoreMenu
            items={[
              ...(access.blocks.create && blockable(access.blocks.create).length > 0
                ? [
                    {
                      key: 'block',
                      label: t('blocks.menu'),
                      description: t('blocks.menuHint'),
                      onSelect: openBlock,
                    },
                  ]
                : []),
              ...(view
                ? [
                    {
                      key: 'default-view',
                      label: t('defaultView.label'),
                      description: t('defaultView.description'),
                      onSelect: () => saveDefault(view),
                    },
                  ]
                : []),
              {
                key: 'badge-legend',
                label: t('badges.legend'),
                description: t('badges.legendHint'),
                onSelect: () => setLegend(true),
              },
            ]}
          />
        </>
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
  const everyone = new Set(data.professionals.map((p) => p.id))
  // Bloqueio que toma o dia inteiro não estica a grade.
  const bounds = gridBounds(data.hours, [
    ...all.map((a) => ({ startMin: a.startMin, endMin: a.startMin + a.durationMin })),
    ...loaded
      .flatMap((d) => blocksOn(data.blocks, d.date, everyone))
      .filter((b) => b.startMin > 0 && b.endMin < 24 * 60),
  ])
  const groupServiceIds = new Set(data.groupServiceIds)
  const roomsById = new Map(data.rooms.map((r) => [r.id, r]))
  const gridActions: GridActions = {
    group: {
      serviceIds: groupServiceIds,
      capacityOf: (roomId) => (roomId ? (roomsById.get(roomId)?.capacity ?? null) : null),
      onOpen: setOpenedGroup,
    },
    onBlock: access.blocks.edit || access.blocks.remove ? openExistingBlock : undefined,
    canMove: (a) => a.status !== 'done' && covers(access.move, a.professionalId),
    onMove: access.move ? move : undefined,
    onRefused: (refusal) => {
      clearNotices()
      setMoveError(refusal)
    },
  }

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
        {...gridActions}
        day={days[0]}
        appointments={filtered}
        rooms={data.rooms}
        hours={data.hours}
        bounds={bounds}
        professionals={byId}
        names={names}
        canManage={canManageRooms}
        onSlot={onSlot}
        onOpen={setOpened}
      />
    )
  } else if (view === 'day') {
    grid = (
      <DayGrid
        {...gridActions}
        blocks={data.blocks}
        day={days[0]}
        appointments={filtered}
        hours={data.hours}
        bounds={bounds}
        columns={chosen}
        professionals={byId}
        names={names}
        single={phone}
        onSlot={onSlot}
        onOpen={setOpened}
      />
    )
  } else if (view) {
    grid = (
      <WeekGrid
        {...gridActions}
        blocks={data.blocks}
        shownProfessionals={new Set(chosen.map((p) => p.id))}
        days={days}
        appointments={filtered}
        hours={data.hours}
        bounds={bounds}
        professionals={byId}
        names={names}
        wide={view === 'week'}
        onSlot={onSlot}
        onOpen={setOpened}
        onlyProfessional={chosen.length === 1 ? chosen[0].id : undefined}
        // Em 3 dias no celular a coluna não comporta três: um cartão e o "+N".
        capMax={view === 'three_days' && phone ? 2 : 3}
      />
    )
  }

  // Lida de todos os atendimentos: o filtro de profissionais não fecha a turma aberta.
  const groupItems = openedGroup
    ? groupAppointments(data.appointments, groupServiceIds).flatMap((e) =>
        e.kind === 'group' && e.key === openedGroup ? [e.items] : [],
      )[0]
    : undefined
  const groupProfessional = groupItems ? byId.get(groupItems[0].professionalId) : undefined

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
      {created ? (
        <Alert variant="ok" role="status" className="mb-4" data-testid="appointment-created">
          {soldCount > 0
            ? t('schedule.createdWithSale', { count: soldCount })
            : t('schedule.created')}
        </Alert>
      ) : null}
      {notice ? (
        <Alert variant="ok" role="status" className="mb-4" data-testid="agenda-notice">
          {notice === 'moved'
            ? t('move.moved')
            : noticeCount > 1 && notice !== 'created'
              ? t(`blocks.${notice}Many`, { count: noticeCount })
              : t(`blocks.${notice}`)}
        </Alert>
      ) : null}
      {moveError ? (
        <Alert variant="danger" role="alert" className="mb-4" data-testid="agenda-move-error">
          {t(`schedule.errors.${moveError}` as never)}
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
      {opened ? (
        <AppointmentPanel key={opened} appointmentId={opened} onClose={() => setOpened(null)} />
      ) : null}
      {groupItems && groupProfessional ? (
        <GroupPanel
          key={openedGroup}
          items={groupItems}
          professional={groupProfessional}
          roomName={roomsById.get(groupItems[0].roomId ?? '')?.name ?? ''}
          capacity={roomsById.get(groupItems[0].roomId ?? '')?.capacity ?? null}
          allowedProfessionalIds={
            schedule?.services.find((s) => s.id === groupItems[0].serviceId)?.professionalIds ??
            null
          }
          canSchedule={schedule !== null}
          onOpenStudent={(id) => {
            setOpenedGroup(null)
            setOpened(id)
          }}
          onAdd={(prefill) => {
            setOpenedGroup(null)
            openSchedule(prefill)
          }}
          onClose={() => setOpenedGroup(null)}
        />
      ) : null}
      {legend ? <BadgeLegend onClose={() => setLegend(false)} /> : null}
      <MoveDialogs
        confirming={confirming}
        rescheduling={rescheduling}
        pending={movingNow}
        onCloseConfirm={() => setConfirming(null)}
        onCloseReschedule={() => setRescheduling(null)}
        onRun={runMove}
      />
      {blocking ? (
        <BlockPanel
          key={blocking.kind === 'new' ? 'new' : blocking.block.id}
          state={blocking}
          today={data.today}
          professionals={
            blocking.kind === 'new'
              ? blockable(access.blocks.create)
              : data.professionals.filter(
                  (p) => covers(access.blocks.edit, p.id) || p.id === blocking.block.professionalId,
                )
          }
          canEdit={
            blocking.kind === 'new' || covers(access.blocks.edit, blocking.block.professionalId)
          }
          canDelete={
            blocking.kind === 'existing' &&
            covers(access.blocks.remove, blocking.block.professionalId)
          }
          onClose={() => setBlocking(null)}
          onDone={(done, count) => {
            setBlocking(null)
            setNoticeCount(count ?? 1)
            setNotice(done)
          }}
        />
      ) : null}
      {scheduling && schedule ? (
        <SchedulePanel
          options={schedule}
          prefill={scheduling}
          onClose={() => setScheduling(null)}
          onCreated={(sold) => {
            setCreated(true)
            setSoldCount(sold ?? 0)
          }}
        />
      ) : null}
    </>
  )
}
