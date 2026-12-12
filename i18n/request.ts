import { headers } from 'next/headers'
import { getRequestConfig } from 'next-intl/server'
import { getActiveOrg } from '@/lib/tenancy/active-org'
import { LOCALES, localeFromAcceptLanguage, type AppLocale } from './locale'

const isLocale = (value: unknown): value is AppLocale =>
  (LOCALES as readonly unknown[]).includes(value)

// O idioma vem da clínica ativa (conferida no banco). Sem clínica (Entrada): o do navegador. Quem pede um idioma
// de propósito (a administração da plataforma, sempre pt-BR) recebe o que pediu.
export default getRequestConfig(async ({ locale: asked }) => {
  let locale: AppLocale
  if (isLocale(asked)) locale = asked
  else {
    const org = await getActiveOrg()
    locale =
      org && isLocale(org.locale)
        ? org.locale
        : localeFromAcceptLanguage((await headers()).get('accept-language'))
  }
  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  }
})
