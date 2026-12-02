import { getTranslations } from 'next-intl/server'
import { RecoverForm } from '@/components/auth/recover-form'

export default async function RecoverPage() {
  const t = await getTranslations('recover')
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
      <RecoverForm />
    </main>
  )
}
