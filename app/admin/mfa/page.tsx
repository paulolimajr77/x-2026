import { notFound, redirect } from 'next/navigation'
import { MfaForm } from '@/components/admin/mfa-form'
import { platformAdminStatus } from '@/lib/admin/guard'
import { getSessionUser } from '@/lib/supabase/server'

// Cadastro e verificação do segundo fator (TOTP) do administrador da plataforma.
export default async function AdminMfaPage() {
  if (!(await getSessionUser())) redirect('/login?next=/admin/mfa')
  const status = await platformAdminStatus()
  if (status === 'none') notFound()
  if (status === 'ok') redirect('/admin')
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4 py-10">
      <MfaForm />
    </main>
  )
}
