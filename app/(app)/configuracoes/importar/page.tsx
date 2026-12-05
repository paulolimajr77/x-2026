import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ImportView } from '@/components/settings/import/ImportView'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'

// Importar pacientes por planilha (tarefa 1.23). Exige system.import; para gravar, também
// patients.create. As ações conferem de novo no servidor e o banco aplica a RLS.
export default async function ImportPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('system.import')) notFound()
  const t = await getTranslations('patientImport')

  return (
    <ClinicScope orgId={org.id}>
      <SettingsHeader group="account" title={t('title')} subtitle={t('subtitle')} />
      {grants.has('patients.create') ? (
        <ImportView canViewPatients={grants.has('patients.view')} />
      ) : (
        <Alert variant="warn">{t('noPermission')}</Alert>
      )}
    </ClinicScope>
  )
}
