'use client'
import { useTranslations } from 'next-intl'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { clockTime, shortName, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'

/** Marca do profissional: a gota na cor dele. */
export function ColorDrop({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('size-2 flex-none rounded-[9px_9px_9px_2px]', className)}
      style={{ background: color }}
    />
  )
}

const LINE = 'block min-w-0 truncate'

/**
 * Um atendimento na grade, na cor do profissional. Ainda não é botão: o painel do atendimento é
 * a tarefa 1.16. Desmarcado e Falta ficam esmaecidos e com a situação escrita.
 */
export function AppointmentCard({
  appointment: a,
  professional,
  narrow,
  style,
}: {
  appointment: AgendaAppointment
  professional: Professional
  /** Três ou mais lado a lado numa coluna de vários dias: só o essencial. */
  narrow: boolean
  style: React.CSSProperties
}) {
  const t = useTranslations('agenda')
  const time = clockTime(a.startMin)
  const faded = a.status === 'cancelled' || a.status === 'no_show'
  const status = faded ? t(`status.${a.status}`) : null
  const charge = t(`charge.${a.charge}`)
  const full = [status, `${time} ${a.patient}`, a.service, professional.name, charge]
    .filter(Boolean)
    .join(' · ')
  const { color } = professional

  return (
    <li
      data-testid="appointment-card"
      data-status={a.status}
      title={full}
      className={cn(
        'absolute flex min-w-0 flex-col overflow-hidden rounded-lg border leading-[1.28]',
        // Em 60 minutos cabem as três linhas.
        narrow ? 'px-[5px] py-[3px] text-[0.75em] max-desk:px-0.5' : 'px-2 py-1 text-[0.9em]',
        faded && 'border-dashed text-muted-foreground',
      )}
      style={{
        ...style,
        borderColor: `color-mix(in srgb, ${color} 55%, var(--sf))`,
        background: faded ? 'var(--sf2)' : `color-mix(in srgb, ${color} 14%, var(--sf))`,
      }}
    >
      {narrow ? (
        <>
          <span className="sr-only">{full}</span>
          <span aria-hidden="true" className="contents">
            <span className="flex min-w-0 items-center gap-[3px] font-bold">
              {/* Na tela estreita a hora vale mais que a marca: a cor já está no cartão. */}
              <ColorDrop color={color} className="max-desk:hidden" />
              <span className="overflow-hidden tracking-tight whitespace-nowrap">{time}</span>
            </span>
            {status ? <span className={cn(LINE, 'font-bold')}>{status}</span> : null}
            <span className={LINE}>{a.patientShort}</span>
            <span className={cn(LINE, 'text-muted-foreground')}>
              {shortName(professional.name)}
            </span>
          </span>
        </>
      ) : (
        <>
          <span className="flex min-w-0 items-center gap-[5px] font-bold">
            <ColorDrop color={color} />
            <span className="truncate">
              {status ? `${status} · ` : null}
              {time} {a.patient}
            </span>
          </span>
          <span className={LINE}>{a.service}</span>
          <span className={cn(LINE, 'text-muted-foreground')}>
            {professional.name} · {charge}
          </span>
        </>
      )}
    </li>
  )
}
