import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { logout } from '@/lib/auth/actions'

// Área do dono da plataforma. O layout também confere o administrador (com MFA), mas a
// barreira real são as funções platform_* do banco: cada página lê por elas.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePlatformAdmin()
  const t = await getTranslations('admin')
  const tHeader = await getTranslations('header')
  const tEmail = await getTranslations('adminEmail')

  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3">
        <nav aria-label={t('title')} className="flex flex-wrap items-center gap-4 text-sm">
          <span className="font-semibold text-brand">{t('title')}</span>
          <Link href="/admin" className="hover:underline" data-testid="admin-nav-dashboard">
            {t('dashboard')}
          </Link>
          <Link href="/admin/clinics" className="hover:underline" data-testid="admin-nav-clinics">
            {t('clinics')}
          </Link>
          <Link href="/admin/email" className="hover:underline" data-testid="admin-nav-email">
            {tEmail('nav')}
          </Link>
        </nav>
        <form action={logout}>
          <button type="submit" className="rounded-md border px-3 py-1 text-sm">
            {tHeader('logout')}
          </button>
        </form>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </div>
  )
}
