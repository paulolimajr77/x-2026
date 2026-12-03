import { notFound } from 'next/navigation'
import { RoleEditor } from '@/components/settings/roles/RoleEditor'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions, requirePermission } from '@/lib/auth/guards'
import { readRole } from '@/lib/roles/read'

type Props = { params: Promise<{ id: string }> }

// Um perfil: quem tem roles_edit altera; quem só tem roles_view (e o perfil protegido, para
// todos) vê somente leitura. Perfil de outra clínica não existe aqui (404).
export default async function RolePage({ params }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  await requirePermission('clinic_settings.roles_view')
  const grants = await getMyPermissions()
  const role = await readRole(org.id, (await params).id)
  if (!role) notFound()
  const canEdit = grants.has('clinic_settings.roles_edit')

  return (
    <ClinicScope orgId={org.id}>
      <RoleEditor
        key={role.id}
        roleId={role.id}
        savedName={role.name}
        initial={{ name: role.name, description: role.description, state: role.state }}
        readOnly={role.isProtected ? 'protected' : canEdit ? null : 'noPermission'}
        canEdit={canEdit}
        mine={[...grants.keys()]}
      />
    </ClinicScope>
  )
}
