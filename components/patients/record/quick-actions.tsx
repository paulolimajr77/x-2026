'use client'

import { PlusIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { SchedulePanel } from '@/components/agenda/schedule-panel'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import { Button } from '@/components/ui/button'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { SaleOptions } from '@/lib/sales/read'

export type RecordPanel = 'schedule' | 'sale' | null

/** Os painéis de marcar e de vender, já com o paciente da ficha preenchido. */
export function RecordPanels({
  patient,
  scheduleOptions,
  saleOptions,
  panel,
  onClose,
}: {
  patient: { id: string; name: string }
  scheduleOptions: ScheduleOptions | null
  saleOptions: SaleOptions | null
  panel: RecordPanel
  onClose: () => void
}) {
  const router = useRouter()
  const label = { id: patient.id, full_name: patient.name, preferred_name: null, phone_last4: null }
  return (
    <>
      {panel === 'schedule' && scheduleOptions ? (
        <SchedulePanel
          options={scheduleOptions}
          prefill={{ patient: label }}
          onClose={onClose}
          onCreated={() => router.refresh()}
        />
      ) : null}
      {panel === 'sale' && saleOptions ? (
        <NewSalePanel
          options={saleOptions}
          patient={label}
          onClose={onClose}
          onRegistered={() => router.refresh()}
        />
      ) : null}
    </>
  )
}

/** Botão de cada aba: "Novo atendimento" (Atendimentos) ou "Nova venda" (Vendas). */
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
  const [panel, setPanel] = useState<RecordPanel>(null)
  return (
    <>
      {scheduleOptions ? (
        <Button type="button" onClick={() => setPanel('schedule')}>
          <PlusIcon aria-hidden="true" />
          {scheduleLabel ?? t('schedule')}
        </Button>
      ) : null}
      {saleOptions ? (
        // Na aba Vendas é a ação principal do cartão (1.37b).
        <Button type="button" onClick={() => setPanel('sale')}>
          <PlusIcon aria-hidden="true" />
          {t('newSale')}
        </Button>
      ) : null}
      <RecordPanels
        patient={patient}
        scheduleOptions={scheduleOptions}
        saleOptions={saleOptions}
        panel={panel}
        onClose={() => setPanel(null)}
      />
    </>
  )
}
