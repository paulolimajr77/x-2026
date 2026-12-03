import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { RoleEditor } from '@/components/settings/roles/RoleEditor'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions, requirePermission } from '@/lib/auth/guards'
import { duplicateState } from '@/lib/permissions/matrix'
import { readRole } from '@/lib/roles/read'
import { copyName } from '@/lib/roles/schema'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Novo perfil, em branco ou (?from=) como cópia de outro da mesma clínica.
export default async function NewRolePage({ searchParams }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  await requirePermission('clinic_settings.roles_edit')
  const grants = await getMyPermissions()
  const { from } = await searchParams
  const source = typeof from === 'string' ? await readRole(org.id, from) : null
  if (from !== undefined && !source) notFound()
  const t = await getTranslations('roles')
  const copied = source ? duplicateState(source.state, grants) : null

  return (
    <ClinicScope orgId={org.id}>
      <RoleEditor
        key={source?.id ?? 'blank'}
        roleId={null}
        savedName=""
        initial={{
          name: source ? copyName(source.name, t('copySuffix')) : '',
          description: source?.description ?? '',
          state: copied?.state ?? {},
        }}
        readOnly={null}
        canEdit
        mine={[...grants.keys()]}
        copy={
          source && copied ? { source: source.name, dropped: copied.dropped.length } : undefined
        }
      />
    </ClinicScope>
  )
}
