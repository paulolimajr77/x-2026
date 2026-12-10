'use client'
import { useTranslations } from 'next-intl'
import type { CardBadge } from '@/lib/agenda/badges'
import { cn } from '@/lib/utils'

export type ShownBadge = Exclude<CardBadge, null> | 'late_cancelled' | 'pending_payment'

const ICON: Record<ShownBadge, string> = {
  done: '✓',
  no_show: '✕',
  cancelled: '⊘',
  late_cancelled: '⊗',
  unrecorded: '!',
  pending_payment: '⏳',
}

const TONE: Record<ShownBadge, string> = {
  done: 'text-(--status-ok)',
  no_show: 'text-(--status-danger)',
  cancelled: 'text-(--status-danger)',
  late_cancelled: 'text-(--status-danger) ring-1 ring-current',
  unrecorded: 'text-(--status-warn)',
  pending_payment: 'text-(--status-warn)',
}

/** O nome da situação: os do banco vêm de agenda.status; o sem registro tem nome próprio. */
export function useBadgeName() {
  const t = useTranslations('agenda')
  return (badge: ShownBadge) =>
    badge === 'unrecorded' ? t('badges.unrecorded') : t(`status.${badge}`)
}

/**
 * Selo de situação. Cor nunca sozinha: o ícone é decorativo e o nome vai no texto acessível e no
 * title. O fundo é próprio (bg-card), para o selo ler bem sobre qualquer cor de profissional.
 * Num cartão com menos de 220 px, só o ícone aparece.
 */
export function StatusBadge({ badge, className }: { badge: ShownBadge; className?: string }) {
  const name = useBadgeName()(badge)
  return (
    <span
      data-testid={badge === 'pending_payment' ? 'pending-badge' : 'status-badge'}
      data-badge={badge}
      title={name}
      className={cn(
        'pointer-events-none inline-flex items-center gap-1 rounded-md bg-card px-1 py-px text-[0.8em] font-bold shadow-sm',
        TONE[badge],
        className,
      )}
    >
      <span aria-hidden="true">{ICON[badge]}</span>
      <span className="@max-[220px]:sr-only">{name}</span>
    </span>
  )
}
