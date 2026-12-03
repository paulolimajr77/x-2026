import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import { ADMIN_LOCALE } from '@/lib/admin/locale'

/** Textos de /admin no navegador em pt-BR, independentemente do idioma da clínica de quem olha. */
export async function AdminLocale({ children }: { children: React.ReactNode }) {
  const messages = await getMessages({ locale: ADMIN_LOCALE })
  return (
    <NextIntlClientProvider locale={ADMIN_LOCALE} messages={messages}>
      <div lang={ADMIN_LOCALE} className="contents">
        {children}
      </div>
    </NextIntlClientProvider>
  )
}
