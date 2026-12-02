import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/layout/PageHeader'
import type { SettingsNavGroup } from '@/lib/settings-nav'

/** Cabeçalho de uma página de Configurações, com o caminho "Configurações / grupo". */
export async function SettingsHeader({
  title,
  subtitle,
  group = 'clinic',
}: {
  title: string
  subtitle?: string
  group?: SettingsNavGroup
}) {
  const t = await getTranslations('settingsNav')
  return (
    <PageHeader
      breadcrumb={`${t('title')} / ${t(`groups.${group}`)}`}
      title={title}
      subtitle={subtitle}
    />
  )
}
