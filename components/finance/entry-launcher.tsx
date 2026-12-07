'use client'
// Abre um lançamento de receita fora da tela do Financeiro (1.29: aba Financeiro da ficha e aba
// Pagamentos do painel da venda). "open" abre a edição para quem tem finance.edit (senão, só
// leitura); "pay" abre o "Marcar recebido" (o "Registrar <valor>" do painel da venda).
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { getEntryPanelData, type EntryPanelResult } from '@/lib/finance/entry-panel-actions'
import { EntryPanel } from './entry-panel'
import { MarkPaidPanel } from './mark-paid-panel'
import { fullDay, money, useFinanceText, type Money } from './shared'

export function EntryLauncher({
  entryId,
  mode,
  onClose,
}: {
  entryId: string
  mode: 'open' | 'pay'
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { message } = useFinanceText()
  const clinic = useRenderedClinic()
  const [loaded, setLoaded] = useState<EntryPanelResult | null>(null)

  useEffect(() => {
    let current = true
    void getEntryPanelData(clinic, entryId)
      .then((next) => {
        if (current) setLoaded(next)
      })
      .catch(() => {
        if (current) setLoaded({ ok: false, error: 'generic' })
      })
    return () => {
      current = false
    }
  }, [clinic, entryId])

  if (!loaded || !loaded.ok) {
    return (
      <SidePanel open onClose={onClose} title={t('entry.title')} cancelLabel={t('entry.close')}>
        {loaded && !loaded.ok ? (
          <Alert variant="danger">{message(loaded.error)}</Alert>
        ) : (
          <p role="status" className="text-muted-foreground">
            {t('entry.loading')}
          </p>
        )}
      </SidePanel>
    )
  }

  const { entry, categories, methods, today, canEdit } = loaded.data
  const format = loaded.data.money as Money

  if (canEdit && mode === 'pay' && entry.status === 'pending') {
    return (
      <MarkPaidPanel
        entry={entry}
        methods={methods}
        today={today}
        money={format}
        onClose={onClose}
      />
    )
  }
  if (canEdit && mode === 'open' && entry.status === 'pending') {
    return (
      <EntryPanel
        kind="income"
        entry={entry}
        categories={categories}
        methods={methods}
        today={today}
        money={format}
        canManageCategories={false}
        canPickPatient={false}
        onClose={onClose}
      />
    )
  }

  // Só leitura: quem não edita o financeiro, ou lançamento já recebido.
  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('entry.title')}
      subtitle={entry.description}
      cancelLabel={t('entry.close')}
    >
      <dl className="flex flex-col gap-2 text-sm" data-testid="entry-readonly">
        <div className="flex flex-wrap justify-between gap-x-4">
          <dt className="text-muted-foreground">{t('entry.amount')}</dt>
          <dd className="font-semibold text-ink">{money(entry.amountCents, format)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-4">
          <dt className="text-muted-foreground">{t('entry.due')}</dt>
          <dd className="font-semibold text-ink">{fullDay(entry.dueDate, format.locale)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-4">
          <dt className="text-muted-foreground">{t('entry.status')}</dt>
          <dd className="font-semibold text-ink">
            {entry.status === 'paid' && entry.paidDay
              ? t('entry.paidOn', { date: fullDay(entry.paidDay, format.locale) })
              : t('entry.pending')}
          </dd>
        </div>
      </dl>
    </SidePanel>
  )
}
