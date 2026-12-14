import { getTranslations } from 'next-intl/server'

export default async function InboxPage() {
  const t = await getTranslations('inbox')
  return <p className="m-auto px-4 text-center text-sm text-muted-foreground">{t('pickOne')}</p>
}
