import { Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'

/** Cartão "Usuários do plano — N de M em uso" com a barra e quantas vagas restam. */
export function UsageCard({ used, max }: { used: number; max: number }) {
  const t = useTranslations('team.usage')
  const left = Math.max(0, max - used)
  return (
    <Card data-testid="team-usage">
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink [&>svg]:size-[18px]"
          >
            <Users />
          </span>
          <h2 className="min-w-0 text-[1.1em] font-semibold break-words">{t('title')}</h2>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="font-bold" data-testid="team-usage-count">
            {t('count', { used, max })}
          </p>
          <p className="text-xs text-muted-foreground">
            {left === 0 ? t('full') : `${t('remaining', { count: left })} · ${t('fromPlan')}`}
          </p>
        </div>
        <Progress
          aria-label={t('barLabel')}
          value={Math.min(used, max)}
          max={Math.max(max, 1)}
          indicatorClassName={left === 0 ? 'bg-destructive' : undefined}
        />
      </CardContent>
    </Card>
  )
}
