'use client'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { MemberAvatar } from '@/components/settings/team/MemberAvatar'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { saveMyData, saveMyMembershipPrefs } from '@/lib/account/actions'
import { INITIAL_ACCOUNT_STATE, type AgendaView, type UserProfile } from '@/lib/account/schema'
import type { AgendaColorKey } from '@/lib/agenda/colors'
import { MyDataTab } from './MyDataTab'
import { PreferencesTab } from './PreferencesTab'
import { ProfessionalTab } from './ProfessionalTab'
import { SecurityTab, type SessionView } from './SecurityTab'

const TABS = ['data', 'professional', 'preferences', 'security'] as const
type Tab = (typeof TABS)[number]

export type MyProfileProps = {
  /** Pessoa em que a tela foi desenhada: vai em cada ação, só para o servidor comparar. */
  userId: string
  needsCode: boolean
  country: 'BR' | 'PT'
  email: string
  displayName: string
  fallbackName: string
  roleName: string
  profile: UserProfile | null
  membership: {
    jobTitle: string | null
    council: string | null
    councilNumber: string | null
    specialty: string | null
    agendaColor: AgendaColorKey
    agendaView: AgendaView
  }
  usedByOthers: AgendaColorKey[]
  hasPassword: boolean
  hasGoogle: boolean
  sessions: SessionView[]
}

/**
 * "Meu perfil": cartão da pessoa e quatro abas. O botão "Salvar" do cabeçalho envia o
 * formulário da aba aberta; as abas ficam montadas, então trocar de aba não perde o digitado.
 */
export function MyProfileView(props: MyProfileProps) {
  const t = useTranslations('myProfile')
  const clinic = useRenderedClinic()
  const base = useId()
  const [tab, setTab] = useState<Tab>('data')

  const [dataState, dataAction, savingData] = useActionState(
    saveMyData.bind(null, props.userId, props.country),
    INITIAL_ACCOUNT_STATE,
  )
  const [colorState, colorAction, savingColor] = useActionState(
    saveMyMembershipPrefs.bind(null, clinic, props.userId),
    INITIAL_ACCOUNT_STATE,
  )
  const [viewState, viewAction, savingView] = useActionState(
    saveMyMembershipPrefs.bind(null, clinic, props.userId),
    INITIAL_ACCOUNT_STATE,
  )
  const forms = {
    data: { id: `${base}-data`, action: dataAction, state: dataState },
    professional: { id: `${base}-professional`, action: colorAction, state: colorState },
    preferences: { id: `${base}-preferences`, action: viewAction, state: viewState },
  }
  const saving = savingData || savingColor || savingView
  const subtitle = [
    props.membership.jobTitle ?? t('noJobTitle'),
    props.email,
    props.roleName ? t('role', { role: props.roleName }) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="flex flex-col">
      <SettingsHeader
        group="account"
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          tab === 'security' ? null : (
            <Button type="submit" form={forms[tab].id} disabled={saving} data-testid="profile-save">
              <Check aria-hidden="true" />
              {saving ? t('saving') : t('save')}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-4">
        <Card
          className="flex-row items-center gap-4 px-5 max-tab:px-3.5"
          data-testid="profile-card"
        >
          <MemberAvatar name={props.displayName} className="size-16 flex-none text-lg" />
          <div className="min-w-0">
            <p className="text-[1.1em] font-bold break-words">{props.displayName}</p>
            <p className="break-words text-muted-foreground">{subtitle}</p>
          </div>
        </Card>
        <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)} className="gap-4">
          <TabsList aria-label={t('tabsLabel')}>
            {TABS.map((key) => (
              <TabsTrigger key={key} value={key} data-testid={`profile-tab-${key}`}>
                {t(`tabs.${key}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="data" forceMount className="data-[state=inactive]:hidden">
            <MyDataTab
              form={forms.data}
              profile={props.profile}
              fallbackName={props.fallbackName}
              email={props.email}
            />
          </TabsContent>
          <TabsContent value="professional" forceMount className="data-[state=inactive]:hidden">
            <ProfessionalTab
              form={forms.professional}
              council={props.membership.council}
              councilNumber={props.membership.councilNumber}
              specialty={props.membership.specialty}
              color={props.membership.agendaColor}
              usedByOthers={props.usedByOthers}
            />
          </TabsContent>
          <TabsContent value="preferences" forceMount className="data-[state=inactive]:hidden">
            <PreferencesTab form={forms.preferences} view={props.membership.agendaView} />
          </TabsContent>
          <TabsContent value="security">
            <SecurityTab
              userId={props.userId}
              needsCode={props.needsCode}
              email={props.email}
              hasPassword={props.hasPassword}
              hasGoogle={props.hasGoogle}
              sessions={props.sessions}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
