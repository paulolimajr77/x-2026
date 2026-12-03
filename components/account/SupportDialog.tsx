'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { Button } from '@/components/ui/button'
import type { SupportContacts } from '@/lib/account/support'

function Line({
  label,
  value,
  href,
  openLabel,
  testId,
}: {
  label: string
  value: string
  href: string
  openLabel: string
  testId: string
}) {
  const t = useTranslations('support')
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      // Sem permissão de copiar: o texto continua à vista para selecionar.
    }
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3.5" data-testid={testId}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-bold break-all">{value}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild className="max-desk:min-h-11">
          <a href={href} target="_blank" rel="noopener noreferrer">
            {openLabel}
          </a>
        </Button>
        <Button type="button" variant="outline" className="max-desk:min-h-11" onClick={copy}>
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
    </div>
  )
}

/** "Ajuda e suporte": só as formas de contato que o servidor tem configuradas. */
export function SupportDialog({
  contacts,
  onClose,
}: {
  contacts: SupportContacts
  onClose: () => void
}) {
  const t = useTranslations('support')
  return (
    <CenterDialog title={t('title')} onClose={onClose} testId="support-dialog">
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground">{t('description')}</p>
        {contacts.whatsapp ? (
          <Line
            testId="support-whatsapp"
            label={t('whatsapp')}
            value={contacts.whatsapp.label}
            href={contacts.whatsapp.url}
            openLabel={t('openWhatsapp')}
          />
        ) : null}
        {contacts.email ? (
          <Line
            testId="support-email"
            label={t('email')}
            value={contacts.email}
            href={`mailto:${contacts.email}`}
            openLabel={t('openEmail')}
          />
        ) : null}
      </div>
    </CenterDialog>
  )
}
