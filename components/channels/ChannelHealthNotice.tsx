'use client'
// O número está conectado, mas não inteiro (porte de components/connections/DefeitoDoNumero.tsx):
// restrição do WhatsApp (463/475) e envios segurados pelo disjuntor. O status não muda.
import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Alert } from '@/components/ui/alert'
import { HelpTip } from '@/components/ui/help-tip'

export type ChannelHold = { reason: 'block_rate' | 'response_rate'; until: string | null }

export function ChannelHealthNotice({
  restricted,
  hold,
}: {
  restricted: string | null
  hold: ChannelHold | null
}) {
  const t = useTranslations('whatsappChannels.health')
  const notices = [
    ...(restricted
      ? [{ key: restricted === '475' ? ('r475' as const) : ('r463' as const), at: null }]
      : []),
    ...(hold ? [{ key: hold.reason, at: hold.until }] : []),
  ]
  return notices.map(({ key, at }) => (
    <Alert key={key} variant="warn" data-testid={`channel-health-${key}`}>
      <TriangleAlert aria-hidden="true" />
      <div className="flex items-start gap-1">
        <p className="min-w-0">
          {t(`${key}.text`)} {at ? t('holdUntil', { at }) : null}
        </p>
        <HelpTip label={t(`${key}.title`)}>{t(`${key}.help`)}</HelpTip>
      </div>
    </Alert>
  ))
}
