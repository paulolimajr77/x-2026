'use client'
// As janelas da remarcação pela grade: os avisos do horário e, dentro do prazo, "Quem pediu?".
import { useTranslations } from 'next-intl'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { Button } from '@/components/ui/button'
import type { MoveResult } from '@/lib/agenda/edit-actions'
import type { MoveTarget } from '@/lib/agenda/grid-move'
import type { AgendaAppointment } from '@/lib/agenda/read'
import type { RescheduleChoice } from '@/lib/agenda/schema'
import { refuses } from '@/lib/agenda/slots'
import { RescheduleDialog } from './reschedule-dialog'

export type PendingMove = {
  appointment: AgendaAppointment
  target: MoveTarget
  issues: MoveResult['issues']
}

export function MoveDialogs({
  confirming,
  rescheduling,
  pending,
  onCloseConfirm,
  onCloseReschedule,
  onRun,
}: {
  confirming: PendingMove | null
  rescheduling: Omit<PendingMove, 'issues'> | null
  pending: boolean
  onCloseConfirm: () => void
  onCloseReschedule: () => void
  onRun: (
    appointment: AgendaAppointment,
    target: MoveTarget,
    confirmed: boolean,
    reschedule?: RescheduleChoice,
  ) => void
}) {
  const t = useTranslations('agenda')
  // O que se recusa não se força: sem o botão de confirmar.
  const refused = refuses(confirming?.issues ?? [])
  return (
    <>
      {confirming ? (
        <CenterDialog
          title={t(refused ? 'move.refusedTitle' : 'move.confirmTitle')}
          onClose={onCloseConfirm}
          footer={
            <>
              <Button type="button" variant="outline" onClick={onCloseConfirm}>
                {t('move.cancel')}
              </Button>
              {refused ? null : (
                <Button
                  type="button"
                  disabled={pending}
                  onClick={() => onRun(confirming.appointment, confirming.target, true)}
                >
                  {t('move.confirm')}
                </Button>
              )}
            </>
          }
        >
          <ul className="list-disc pl-5" data-testid="agenda-move-issues">
            {confirming.issues.map((issue) => (
              <li key={issue}>
                {t(
                  issue === 'professional_off'
                    ? 'schedule.errors.outsideProfessionalHours'
                    : `schedule.issues.${issue}`,
                )}
              </li>
            ))}
          </ul>
        </CenterDialog>
      ) : null}
      {rescheduling ? (
        <RescheduleDialog
          appointmentId={rescheduling.appointment.id}
          to={rescheduling.target}
          pending={pending}
          onClose={onCloseReschedule}
          // A pergunta só chega depois dos avisos do horário: eles já foram aceitos.
          onConfirm={(choice) => onRun(rescheduling.appointment, rescheduling.target, true, choice)}
        />
      ) : null}
    </>
  )
}
