import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ImportView } from '@/components/settings/import/ImportView'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { canImport } from '@/lib/import/access'

// Importar pacientes por planilha (tarefa 1.23). Só para quem pode importar (lib/import/access);
// as ações conferem de novo no servidor e o banco recusa.
export default async function ImportPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  if (!canImport(await getMyPermissions())) notFound()
  const t = await getTranslations('patientImport')

  return (
    <ClinicScope orgId={org.id}>
      <SettingsHeader group="account" title={t('title')} subtitle={t('subtitle')} />
      <ImportView />
    </ClinicScope>
  )
}
