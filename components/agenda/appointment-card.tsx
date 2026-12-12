'use client'
import { useTranslations } from 'next-intl'
import { cardBadge } from '@/lib/agenda/badges'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { clockTime, shortName, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { reasonLine } from '@/lib/agenda/status-reason'
import { useDragCard } from './dnd-layer'
import { StatusBadge, useBadgeName } from './status-badge'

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
 * Um atendimento na grade, na cor do profissional; clicar abre o painel dele. Desmarcado e Falta
 * ficam esmaecidos e com a situação escrita.
 */
export function AppointmentCard({
  appointment: a,
  professional,
  narrow,
  style,
  onOpen,
  movable,
  nowIso,
}: {
  appointment: AgendaAppointment
  professional: Professional
  /** Três ou mais lado a lado numa coluna de vários dias: só o essencial. */
  narrow: boolean
  style: React.CSSProperties
  onOpen: (id: string) => void
  /** Pode ser arrastado para remarcar. */
  movable: boolean
  /** Nulo antes de o navegador saber a hora: nenhum selo é desenhado. */
  nowIso: string | null
}) {
  const t = useTranslations('agenda')
  // Aguardando pagamento (1.35) tem o selo ⏳ próprio; o relógio só liga os outros selos.
  const awaiting = a.status === 'pending_payment'
  const badge = nowIso
    ? awaiting
      ? 'pending_payment'
      : cardBadge(a.status, a.endsAt, nowIso, a.lateCancel)
    : null
  const time = clockTime(a.startMin)
  const faded = a.status === 'cancelled' || a.status === 'no_show'
  const status =
    faded || awaiting ? t(`status.${a.lateCancel ? 'late_cancelled' : a.status}`) : null
  const reason = a.lateCancel
    ? `${status} · ${a.reason ?? t('reason.none')}`
    : reasonLine(a.status, a.reason, t)
  const charge = a.session
    ? t('charge.packageSession', { number: a.session.number, total: a.session.total })
    : t(`charge.${a.charge}`)
  const full = [reason ?? status, `${time} ${a.patient}`, a.service, professional.name, charge]
    .filter(Boolean)
    .join(' · ')
  // O selo não recebe o mouse: o nome dele vai na dica do cartão (falta e desmarcado já estão).
  const badgeName = useBadgeName()
  const hint = badge && !faded ? `${badgeName(badge)} · ${full}` : full
  const { color } = professional
  const { setNode, handlers, dragging, style: dragStyle } = useDragCard(a.id, movable)

  return (
    <li
      ref={setNode}
      {...handlers}
      // Toque longo no Android abre menu/seleção e rouba o gesto de arrastar (dono, Moto G9 Play).
      onContextMenu={(event) => {
        if (movable && window.matchMedia('(pointer: coarse)').matches) event.preventDefault()
      }}
      data-testid="appointment-card"
      data-agenda-card=""
      data-appointment-id={a.id}
      data-status={a.status}
      title={hint}
      className={cn(
        '@container absolute flex min-w-0 flex-col overflow-hidden rounded-lg border leading-[1.28]',
        narrow ? 'text-[0.75em]' : 'text-[0.9em]',
        faded && 'border-dashed text-muted-foreground',
        movable && 'touch-manipulation select-none [-webkit-touch-callout:none]',
        dragging && 'shadow-lg',
      )}
      style={{
        ...style,
        ...dragStyle,
        borderColor: `color-mix(in srgb, ${color} 55%, var(--sf))`,
        background: faded ? 'var(--sf2)' : `color-mix(in srgb, ${color} 14%, var(--sf))`,
      }}
    >
      <button
        type="button"
        onClick={() => onOpen(a.id)}
        className={cn(
          'flex min-h-0 w-full min-w-0 flex-1 cursor-pointer flex-col overflow-hidden rounded-[inherit] text-left focus-visible:-outline-offset-2',
          // Em 60 minutos cabem as três linhas.
          narrow ? 'px-[5px] py-[3px] max-desk:px-0.5' : 'px-2 py-1',
        )}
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
              {a.session ? (
                <span className={cn(LINE, 'text-muted-foreground')}>{charge}</span>
              ) : null}
              <span className={cn(LINE, 'text-muted-foreground')}>
                {shortName(professional.name)}
              </span>
            </span>
          </>
        ) : (
          <>
            {/* Espaço do selo: o nome corta antes dele (só ícone abaixo de 220 px). */}
            <span
              className={cn(
                'flex min-w-0 items-center gap-[5px] font-bold',
                badge && 'pr-4 @min-[220px]:pr-24',
              )}
            >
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
      </button>
      {/* Cartão apertado: o selo vai embaixo, longe da hora e do nome. */}
      {badge ? (
        <StatusBadge
          badge={badge}
          className={cn('absolute right-0.5 z-[1]', narrow ? 'bottom-0.5' : 'top-0.5')}
        />
      ) : null}
    </li>
  )
}
