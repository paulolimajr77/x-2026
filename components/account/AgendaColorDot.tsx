'use client'
import { useTranslations } from 'next-intl'
import { agendaColorHex, type AgendaColorKey } from '@/lib/agenda/colors'
import { cn } from '@/lib/utils'

/** Marca da cor do profissional (um canto reto, como no desenho), com o nome para o leitor. */
export function AgendaColorDot({
  color,
  className,
}: {
  color: AgendaColorKey
  className?: string
}) {
  const t = useTranslations('agendaColors')
  return (
    <span
      role="img"
      aria-label={t(color)}
      title={t(color)}
      data-testid="agenda-color-dot"
      data-color={color}
      className={cn('inline-block size-3.5 flex-none rounded-[999px_999px_999px_3px]', className)}
      style={{ backgroundColor: agendaColorHex(color) }}
    />
  )
}
