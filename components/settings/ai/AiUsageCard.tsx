'use client'
// O consumo de IA do mês (2.7), na tela da clínica e na ficha dela em /admin. Sempre em US$.
import { TriangleAlertIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { testAiReply } from '@/lib/ai/actions'
import { formatUsdMicros } from '@/lib/money'
import type { Database } from '@/lib/supabase/database.types'

export type AiUsage = Database['public']['Functions']['ai_budget_status']['Returns'][number]

/** Acima disto, em média por resposta de atendimento, o contexto está caro. */
const EXPENSIVE_CONTEXT_TOKENS = 30_000

export function AiFallbackNotice({ usage, admin }: { usage: AiUsage; admin?: boolean }) {
  const t = useTranslations('aiSettings.usage')
  const tReason = useTranslations('aiSettings.reasons')
  const { notice_source: source, notice_reason: reason, notice_label: label } = usage
  // A queda da IA incluída é assunto da plataforma: a clínica não a vê.
  if (!source || (source !== 'own' && !admin)) return null
  const key = source === 'included' ? 'noticeIncluded' : admin ? 'noticeClinicKey' : 'noticeOwnKey'
  return (
    <Alert variant="warn" data-testid="ai-fallback-notice">
      <TriangleAlertIcon aria-hidden="true" />
      {/* Sem saldo pode não ter havido queda nenhuma: o texto não diz quem respondeu. */}
      <span>
        {t(reason === 'no_credit' ? `${key}NoCredit` : key, {
          label: label ?? t('unnamedKey'),
          reason: tReason(reason as never),
        })}
      </span>
    </Alert>
  )
}

export function AiUsageSummary({ usage, admin }: { usage: AiUsage; admin?: boolean }) {
  const t = useTranslations('aiSettings.usage')
  const locale = useLocale()
  // Os tipos gerados não sabem que a cota pode ser nula.
  const quota = ((usage.allowance_usd_cents as number | null) ?? 0) * 10_000
  const used = formatUsdMicros(usage.included_used_micros, locale)
  return (
    <div className="flex flex-col gap-2" data-testid="ai-usage">
      <p className="font-semibold">
        {quota > 0
          ? t('used', { used, total: formatUsdMicros(quota, locale) })
          : t('usedNoQuota', { used })}
      </p>
      {quota > 0 ? (
        <Progress
          value={Math.min(usage.included_used_micros, quota)}
          max={quota}
          aria-label={t('barLabel')}
        />
      ) : null}
      <ul className="text-xs text-muted-foreground">
        <li>{t('own', { value: formatUsdMicros(usage.own_used_micros, locale) })}</li>
        {usage.unpriced_calls > 0 ? (
          <li>{t('unpriced', { count: usage.unpriced_calls })}</li>
        ) : null}
        {admin ? (
          <>
            <li>{t('blocked', { count: usage.blocked_calls })}</li>
            <li>{t('fallbacks', { count: usage.fallback_calls })}</li>
          </>
        ) : null}
      </ul>
      {usage.avg_turn_input_tokens > EXPENSIVE_CONTEXT_TOKENS ? (
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="warn">{t('expensive')}</Badge>
          {t('expensiveHint', { tokens: usage.avg_turn_input_tokens })}
        </p>
      ) : null}
    </div>
  )
}

/** Botão provisório, até haver o teste dos agentes: uma chamada de verdade, só do Administrador. */
export function AiTestReply() {
  const t = useTranslations('aiSettings.testReply')
  const clinic = useRenderedClinic()
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const run = () => {
    setResult(null)
    startTransition(async () => {
      const reply = await testAiReply(clinic)
      setResult(
        reply.ok
          ? { ok: true, text: reply.text }
          : { ok: false, text: t(`errors.${reply.error}` as never) },
      )
    })
  }

  return (
    <div className="flex flex-col items-start gap-2 border-t pt-3">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={pending}
        onClick={run}
        data-testid="ai-test-reply"
      >
        {pending ? t('running') : t('button')}
      </Button>
      <p className="text-xs text-muted-foreground">{t('hint')}</p>
      {result ? (
        <Alert variant={result.ok ? 'ai' : 'danger'} data-testid="ai-test-result">
          <span className="break-words">{result.text}</span>
        </Alert>
      ) : null}
    </div>
  )
}
