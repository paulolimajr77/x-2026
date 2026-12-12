'use client'
import { useTranslations } from 'next-intl'
import { Alert } from '@/components/ui/alert'

/** Aviso de risco da conta por QR code, com o aceite obrigatório. */
export function RiskNotice({
  accepted,
  disabled,
  onChange,
}: {
  accepted: boolean
  disabled?: boolean
  onChange: (accepted: boolean) => void
}) {
  const t = useTranslations('whatsappChannels.risk')
  return (
    <div className="flex flex-col gap-2.5">
      <Alert variant="warn" role="note">
        <p>
          {t('warning')} {t('official')}
        </p>
      </Alert>
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={accepted}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 size-5 flex-none accent-primary"
          data-testid="risk-accept"
        />
        <span>{t('accept')}</span>
      </label>
    </div>
  )
}
