'use client'

import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { SchedulePanel } from '@/components/agenda/schedule-panel'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import { Button } from '@/components/ui/button'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { SaleOptions } from '@/lib/sales/read'

export function RecordQuickActions({
  patient,
  scheduleOptions,
  saleOptions,
  scheduleLabel,
}: {
  patient: { id: string; name: string }
  scheduleOptions: ScheduleOptions | null
  saleOptions: SaleOptions | null
  scheduleLabel?: string
}) {
  const t = useTranslations('patients')
  const router = useRouter()
  const [panel, setPanel] = useState<'schedule' | 'sale' | null>(null)
  const label = { id: patient.id, full_name: patient.name, preferred_name: null, phone_last4: null }
  return (
    <>
      {scheduleOptions ? (
        <Button type="button" onClick={() => setPanel('schedule')}>
          {scheduleLabel ?? t('schedule')}
        </Button>
      ) : null}
      {saleOptions ? (
        <Button type="button" variant="outline" onClick={() => setPanel('sale')}>
          {t('newSale')}
        </Button>
      ) : null}
      {panel === 'schedule' && scheduleOptions ? (
        <SchedulePanel
          options={scheduleOptions}
          prefill={{ patient: label }}
          onClose={() => setPanel(null)}
          onCreated={() => router.refresh()}
        />
      ) : null}
      {panel === 'sale' && saleOptions ? (
        <NewSalePanel
          options={saleOptions}
          patient={label}
          onClose={() => setPanel(null)}
          onRegistered={() => router.refresh()}
        />
      ) : null}
    </>
  )
}
