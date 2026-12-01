import { getRequestConfig } from 'next-intl/server'
import { getActiveOrg } from '@/lib/tenancy/active-org'
import { DEFAULT_LOCALE, LOCALES, type AppLocale } from './locale'

// O idioma vem da clínica ativa (conferida no banco). Sem clínica: pt-BR.
export default getRequestConfig(async () => {
  const org = await getActiveOrg()
  const locale: AppLocale =
    org && (LOCALES as readonly string[]).includes(org.locale) ? org.locale : DEFAULT_LOCALE
  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  }
})
