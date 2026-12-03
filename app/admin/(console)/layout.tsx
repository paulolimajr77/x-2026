import { AdminLocale } from '@/components/admin/AdminLocale'
import { AdminShell } from '@/components/admin/AdminShell'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { displayName } from '@/lib/display-name'
import { getSessionUser } from '@/lib/supabase/server'

// Área do dono da plataforma. O layout também confere o administrador (com MFA), mas a
// barreira real são as funções platform_* do banco: cada página lê por elas.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePlatformAdmin()
  const user = await getSessionUser()

  return (
    <AdminLocale>
      <AdminShell userName={displayName(user?.user_metadata, user?.email)}>{children}</AdminShell>
    </AdminLocale>
  )
}
