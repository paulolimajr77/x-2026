import { getTranslations } from 'next-intl/server'
import { AuthCard } from '@/components/auth/AuthCard'
import { RecoverForm } from '@/components/auth/recover-form'

export default async function RecoverPage() {
  const t = await getTranslations('recover')
  return (
    <AuthCard title={t('title')} subtitle={t('description')}>
      <RecoverForm />
    </AuthCard>
  )
}
