'use client'
import { useTranslations } from 'next-intl'
import { groupBadge, groupSummary } from '@/lib/agenda/groups'
import type { AgendaAppointment } from '@/lib/agenda/read'
import { clockTime, shortName, type Professional } from '@/lib/agenda/view'
import { cn } from '@/lib/utils'
import { ColorDrop } from './appointment-card'
import { StatusBadge } from './status-badge'

const LINE = 'block min-w-0 truncate'

/**
 * A turma de uma aula em grupo na grade: um cartão no lugar dos atendimentos soltos, com "Turma ·
 * 3/4", o serviço e os nomes dos alunos. Clicar abre o painel da turma. O selo só aparece quando
 * todos têm a mesma situação; a de cada aluno fica no painel. Turma não se arrasta.
 */
export function GroupCard({
  groupKey,
  items,
  professional,
  capacity,
  narrow,
  style,
  onOpen,
  nowIso,
}: {
  groupKey: string
  /** Os alunos (atendimentos da turma, nenhum desmarcado). */
  items: AgendaAppointment[]
  professional: Professional
  /** Vagas da sala; nulo = sem limite. */
  capacity: number | null
  /** Três ou mais lado a lado numa coluna de vários dias: só o essencial. */
  narrow: boolean
  style: React.CSSProperties
  onOpen: (key: string) => void
  /** Nulo antes de o navegador saber a hora: nenhum selo é desenhado. */
  nowIso: string | null
}) {
  const t = useTranslations('agenda.group')
  const first = items[0]
  const { enrolled } = groupSummary(items, capacity)
  const label =
    capacity === null ? t('cardUnlimited', { enrolled }) : t('card', { enrolled, capacity })
  const badge = nowIso ? groupBadge(items, nowIso) : null
  const time = clockTime(Math.min(...items.map((a) => a.startMin)))
  const names = items.map((a) => a.patientShort).join(', ')
  const { color } = professional
  const hint = [time, label, first.service, professional.name, names].join(' · ')

  return (
    <li
      data-testid="group-card"
      data-agenda-card=""
      data-group-key={groupKey}
      title={`${t('cardHint')}: ${hint}`}
      className={cn(
        '@container absolute flex min-w-0 flex-col overflow-hidden rounded-lg border leading-[1.28]',
        narrow ? 'text-[0.75em]' : 'text-[0.9em]',
      )}
      style={{
        ...style,
        borderColor: `color-mix(in srgb, ${color} 55%, var(--sf))`,
        background: `color-mix(in srgb, ${color} 14%, var(--sf))`,
      }}
    >
      <button
        type="button"
        onClick={() => onOpen(groupKey)}
        className={cn(
          'flex min-h-0 w-full min-w-0 flex-1 cursor-pointer flex-col overflow-hidden rounded-[inherit] text-left focus-visible:-outline-offset-2',
          narrow ? 'px-[5px] py-[3px] max-desk:px-0.5' : 'px-2 py-1',
        )}
      >
        {/* Espaço do selo: o texto corta antes dele (só ícone abaixo de 220 px). */}
        <span
          className={cn(
            'flex min-w-0 items-center gap-[5px] font-bold',
            badge && !narrow && 'pr-4 @min-[220px]:pr-24',
          )}
        >
          <ColorDrop color={color} className={narrow ? 'max-desk:hidden' : undefined} />
          <span className="overflow-hidden tracking-tight whitespace-nowrap">{time}</span>
          <span data-testid="group-card-label" className="truncate">
            {label}
          </span>
        </span>
        {narrow ? null : (
          <span className={LINE}>
            {first.service} · {professional.name}
          </span>
        )}
        <span className={cn(LINE, 'text-muted-foreground')}>{names}</span>
        {narrow ? (
          <span className={cn(LINE, 'text-muted-foreground')}>{shortName(professional.name)}</span>
        ) : null}
      </button>
      {badge ? (
        <StatusBadge
          badge={badge}
          className={cn('absolute right-0.5 z-[1]', narrow ? 'bottom-0.5' : 'top-0.5')}
        />
      ) : null}
    </li>
  )
}
