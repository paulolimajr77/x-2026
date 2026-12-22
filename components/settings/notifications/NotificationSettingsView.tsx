'use client'
// Definições › Notificações, em duas abas (ORDENS 6): "Neste aparelho" (de cada pessoa, no navegador
// dela) e "Da clínica" (só quem edita as configurações da clínica). Cada aba só existe para quem
// pode usá-la; a página e o banco conferem de novo.
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { LockScreenMode } from '@/lib/notifications/lock-screen'
import { ClinicTab } from './ClinicTab'
import { DeviceTab } from './DeviceTab'

export type NoticeOptions = {
  lockScreen: LockScreenMode
  channelColor: boolean
  /** Identificador do som próprio (muda a cada troca); nulo = o som do produto. */
  soundId: string | null
}

export function NotificationSettingsView({
  userId,
  canDevice,
  canClinic,
  options,
}: {
  userId: string
  canDevice: boolean
  canClinic: boolean
  options: NoticeOptions
}) {
  const t = useTranslations('noticeSettings')
  const [tab, setTab] = useState(canDevice ? 'device' : 'clinic')
  return (
    <Tabs value={tab} onValueChange={setTab} className="gap-4">
      <TabsList aria-label={t('tabsLabel')}>
        {canDevice ? (
          <TabsTrigger value="device" data-testid="notice-tab-device">
            {t('tabs.device')}
          </TabsTrigger>
        ) : null}
        {canClinic ? (
          <TabsTrigger value="clinic" data-testid="notice-tab-clinic">
            {t('tabs.clinic')}
          </TabsTrigger>
        ) : null}
      </TabsList>
      {canDevice ? (
        <TabsContent value="device">
          <DeviceTab userId={userId} />
        </TabsContent>
      ) : null}
      {canClinic ? (
        <TabsContent value="clinic">
          <ClinicTab options={options} />
        </TabsContent>
      ) : null}
    </Tabs>
  )
}
