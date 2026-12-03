'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type TeamTab = 'team' | 'roles'
const HREF: Record<TeamTab, string> = {
  team: '/configuracoes/equipe',
  roles: '/configuracoes/equipe?tab=roles',
}

/** Abas "Equipe | Perfis de acesso": cada aba é um endereço, e o conteúdo vem do servidor. */
export function TeamTabs({
  tab,
  allowed,
  children,
}: {
  tab: TeamTab
  allowed: TeamTab[]
  children: React.ReactNode
}) {
  const t = useTranslations('team')
  return (
    <Tabs value={tab} className="gap-4">
      <TabsList aria-label={t('tabsLabel')} data-testid="team-tabs">
        {allowed.map((key) => (
          <TabsTrigger key={key} value={key} asChild>
            <Link
              href={HREF[key]}
              aria-current={tab === key ? 'page' : undefined}
              data-testid={`team-tab-${key}`}
            >
              {t(`tabs.${key}`)}
            </Link>
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} className="flex flex-col gap-4">
        {children}
      </TabsContent>
    </Tabs>
  )
}
