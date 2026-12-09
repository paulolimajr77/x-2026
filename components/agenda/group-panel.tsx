'use client'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatCivilDate } from '@/lib/dates'
import { setAppointmentStatus } from '@/lib/agenda/panel-actions'
import { groupPrefill, joinState } from '@/lib/agenda/groups'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { getRoomOccupancy } from '@/lib/agenda/schedule-actions'
import { clockTime, type Professional } from '@/lib/agenda/view'
import type { SchedulePrefill } from './schedule-panel'

type MarkResult = { done: number; failed: number }

/**
 * O painel da turma: os alunos (cada um abre o painel do atendimento, onde Falta e Desmarcado
 * pedem o motivo), "Adicionar à turma" e "Marcar todos como Realizado". A vaga vem da ocupação
 * real da sala, que inclui atendimento de outro serviço.
 */
export function GroupPanel({
  items,
  professional,
  roomName,
  capacity,
  allowedProfessionalIds,
  canSchedule,
  onOpenStudent,
  onAdd,
  onClose,
}: {
  /** Os alunos, todos do mesmo dia, hora, serviço, profissional e sala. */
  items: AgendaAppointment[]
  professional: Professional
  roomName: string
  /** Vagas da sala; nulo = sem limite. */
  capacity: number | null
  /** Quem faz o serviço (1.10d); nulo = todos. */
  allowedProfessionalIds: string[] | null
  /** Quem não agenda não vê "Adicionar à turma". */
  canSchedule: boolean
  onOpenStudent: (id: string) => void
  onAdd: (prefill: SchedulePrefill) => void
  onClose: () => void
}) {
  const t = useTranslations('agenda.group')
  const ts = useTranslations('agenda.status')
  const tp = useTranslations('agenda.panel')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const first = items[0]
  const { day, startMin, roomId, service } = first
  const durationMin = Math.max(...items.map((a) => a.durationMin))
  const time = clockTime(startMin)
  const scheduled = items.filter((a) => a.status === 'scheduled')

  // A ocupação da sala neste horário; muda quando um aluno troca de situação.
  const signature = items.map((a) => `${a.id}:${a.status}`).join('|')
  const [occupied, setOccupied] = useState<{ signature: string; used: number } | null>(null)
  useEffect(() => {
    if (!roomId) return
    let stale = false
    const load = async () => {
      try {
        const result = await getRoomOccupancy(clinic, { date: day, time, durationMin })
        if (stale || !result.ok) return
        const used = result.rooms.find((r) => r.roomId === roomId)?.used ?? 0
        setOccupied({ signature, used })
      } catch {
        // Sem a ocupação o botão fica desabilitado; o banco confere a lotação ao gravar.
      }
    }
    void load()
    return () => {
      stale = true
    }
  }, [clinic, day, time, durationMin, roomId, signature])
  const used = occupied?.signature === signature ? occupied.used : null
  const join = joinState({
    used,
    capacity,
    allowedProfessionalIds,
    professionalId: first.professionalId,
  })

  const [confirming, setConfirming] = useState(false)
  const [marking, startMarking] = useTransition()
  const [marked, setMarked] = useState<MarkResult | null>(null)
  // Um por um: quem não está Agendado fica como está, e uma falha não para os outros.
  const markAll = () => {
    setConfirming(false)
    setMarked(null)
    startMarking(async () => {
      let failed = 0
      for (const a of scheduled) {
        let error: string | null
        try {
          error = (await setAppointmentStatus(clinic, a.id, 'done')).error
        } catch {
          error = 'generic'
        }
        if (error) failed += 1
      }
      setMarked({ done: scheduled.length - failed, failed })
    })
  }

  const joinHint = {
    full: 'addFull',
    professional: 'addProfessional',
    unknown: 'addLoading',
  } as const
  const spots =
    capacity === null
      ? t('spotsUnlimited')
      : used === null
        ? null
        : t('spots', { free: Math.max(capacity - used, 0), capacity })

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={t('title', { service })}
        subtitle={t('summary', {
          date: formatCivilDate(day, locale, 'dayMonthYear'),
          time,
          professional: professional.name,
          room: roomName,
        })}
        cancelLabel={tp('close')}
      >
        <div className="flex min-w-0 flex-col gap-4" data-testid="group-panel">
          {spots ? <p className="font-bold text-ink">{spots}</p> : null}
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="font-bold text-ink">{t('students')}</h3>
            <ul className="flex flex-col gap-1.5">
              {items.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    data-testid="group-student"
                    title={t('openStudent', { name: a.patient })}
                    onClick={() => onOpenStudent(a.id)}
                    className="flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left hover:bg-primary-soft"
                  >
                    <span className="min-w-0 truncate font-bold">{a.patient}</span>
                    <span className="flex-none text-sm text-muted-foreground">{ts(a.status)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {marked ? (
            <Alert
              variant={marked.failed > 0 ? 'danger' : 'ok'}
              role={marked.failed > 0 ? 'alert' : 'status'}
            >
              {marked.failed > 0
                ? t('markAllPartial', { done: marked.done, total: marked.done + marked.failed })
                : t('markAllDone')}
            </Alert>
          ) : null}

          <div className="flex min-w-0 flex-col gap-2">
            {canSchedule ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  data-testid="group-add"
                  className="min-h-11"
                  disabled={join !== 'ok'}
                  onClick={() => onAdd(groupPrefill(first))}
                >
                  {t('add')}
                </Button>
                {join !== 'ok' ? (
                  <p className="text-sm text-muted-foreground">{t(joinHint[join])}</p>
                ) : null}
              </>
            ) : null}
            <Button
              type="button"
              variant="outline"
              data-testid="group-mark-all"
              className="min-h-11"
              disabled={scheduled.length === 0 || marking}
              onClick={() => setConfirming(true)}
            >
              {t('markAll')}
            </Button>
            {scheduled.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('markAllNone')}</p>
            ) : null}
          </div>
        </div>
      </SidePanel>
      {confirming ? (
        <ConfirmDialog
          title={t('markAllTitle')}
          description={t('markAllBody', { service })}
          confirmLabel={t('markAllConfirm')}
          pending={marking}
          onClose={() => setConfirming(false)}
          onConfirm={markAll}
        />
      ) : null}
    </>
  )
}
