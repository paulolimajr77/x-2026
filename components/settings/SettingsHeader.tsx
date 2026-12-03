import { useTranslations } from 'next-intl'
import { PageHeader } from '@/components/layout/PageHeader'
import type { SettingsNavGroup } from '@/lib/settings-nav'

/**
 * Cabeçalho de uma página de Configurações, com o caminho "Configurações / grupo". Serve às
 * páginas (servidor) e às telas que precisam do botão principal no cabeçalho (navegador).
 */
export function SettingsHeader({
  title,
  subtitle,
  actions,
  group = 'clinic',
}: {
  title: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
  group?: SettingsNavGroup
}) {
  const t = useTranslations('settingsNav')
  return (
    <PageHeader
      breadcrumb={`${t('title')} / ${t(`groups.${group}`)}`}
      title={title}
      subtitle={subtitle}
      actions={actions}
    />
  )
}
