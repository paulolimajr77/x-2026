import { useTranslations } from 'next-intl'
import { usagePercent } from '@/lib/team/schema'

/** Cartão "Usuários do plano — N de M em uso" com a barra e quantas vagas restam. */
export function UsageCard({ used, max }: { used: number; max: number }) {
  const t = useTranslations('team.usage')
  const left = Math.max(0, max - used)
  const percent = usagePercent(used, max)
  return (
    <section className="mb-6 rounded-lg border bg-card p-4" data-testid="team-usage">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-ink">{t('title')}</h3>
        <p className="text-sm text-ink" data-testid="team-usage-count">
          {t('count', { used, max })}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={t('barLabel')}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(used, max)}
        className="mt-3 h-2 overflow-hidden rounded-full bg-accent"
      >
        <div
          className={`h-full ${left === 0 ? 'bg-destructive' : 'bg-brand'}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {left === 0 ? t('full') : t('remaining', { count: left })}
      </p>
    </section>
  )
}
