import { notFound } from 'next/navigation'
import { RoleEditor } from '@/components/settings/roles/RoleEditor'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { readRole } from '@/lib/roles/read'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type Props = { params: Promise<{ id: string }> }

// Um perfil: só o Administrador(a) abre (o perfil protegido aparece somente leitura). Quem não é
// vê "sem acesso" (404), e o perfil de outra clínica não existe aqui (404).
export default async function RolePage({ params }: Props) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!(await isClinicAdmin(await createSupabaseServerClient(), org.id))) notFound()
  const role = await readRole(org.id, (await params).id)
  if (!role) notFound()

  return (
    <ClinicScope orgId={org.id}>
      <RoleEditor
        key={role.id}
        roleId={role.id}
        savedName={role.name}
        initial={{
          name: role.name,
          description: role.description,
          audience: role.audience,
          state: role.state,
        }}
        readOnly={role.isProtected ? 'protected' : null}
        canEdit
        mine={[...grants.keys()]}
      />
    </ClinicScope>
  )
}
