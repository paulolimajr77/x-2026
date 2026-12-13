'use client'
// Abas da ficha da clínica no /admin (desenho B4IaAdmin). Todas ficam montadas: um formulário
// enviado numa aba não perde o que foi digitado nas outras.
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CLINIC_TABS, type ClinicTab } from './clinic-tabs'

export function ClinicTabs({
  initial,
  panels,
}: {
  initial: ClinicTab
  panels: Record<ClinicTab, React.ReactNode>
}) {
  const t = useTranslations('admin.detail')
  const [tab, setTab] = useState<ClinicTab>(initial)
  return (
    <Tabs value={tab} onValueChange={(next) => setTab(next as ClinicTab)} className="gap-4">
      <TabsList aria-label={t('tabsLabel')}>
        {CLINIC_TABS.map((key) => (
          <TabsTrigger key={key} value={key} data-testid={`clinic-tab-${key}`}>
            {t(`tab_${key}`)}
          </TabsTrigger>
        ))}
      </TabsList>
      {CLINIC_TABS.map((key) => (
        <TabsContent key={key} value={key} forceMount className="data-[state=inactive]:hidden">
          {panels[key]}
        </TabsContent>
      ))}
    </Tabs>
  )
}
