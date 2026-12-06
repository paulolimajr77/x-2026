import Link from 'next/link'
import { getTranslations } from 'next-intl/server'

// Página "não encontrado" no idioma da clínica ativa (sem clínica: pt-BR) e com o visual do app.
export default async function NotFound() {
  const t = await getTranslations('errors')
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-4xl font-semibold text-muted-foreground">404</h1>
      <h2 className="text-xl font-semibold">{t('notFoundTitle')}</h2>
      <p className="text-muted-foreground">{t('notFoundBody')}</p>
      <Link href="/" className="rounded-md border px-4 py-2 text-sm">
        {t('notFoundHome')}
      </Link>
    </main>
  )
}
