import { notFound } from 'next/navigation'
import { RoleEditor } from '@/components/settings/roles/RoleEditor'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions, requirePermission } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { readRole } from '@/lib/roles/read'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type Props = { params: Promise<{ id: string }> }

// Um perfil: o Administrador(a) altera; os demais com roles_view (e o perfil protegido, para
// todos) veem somente leitura. Perfil de outra clínica não existe aqui (404).
export default async function RolePage({ params }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  await requirePermission('clinic_settings.roles_view')
  const grants = await getMyPermissions()
  const role = await readRole(org.id, (await params).id)
  if (!role) notFound()
  const canEdit = await isClinicAdmin(await createSupabaseServerClient(), org.id)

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
