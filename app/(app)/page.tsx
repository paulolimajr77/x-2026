import { getTranslations } from 'next-intl/server'
import { getActiveOrg } from '@/lib/auth/guards'

export default async function HomePage() {
  const t = await getTranslations('home')
  // Toda página da área logada confere a clínica ativa no servidor (o layout não basta).
  const org = await getActiveOrg()
  if (!org) return null

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="mt-2 text-muted-foreground">{t('welcome')}</p>
    </main>
  )
}
