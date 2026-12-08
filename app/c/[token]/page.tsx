// Link do paciente para completar o cadastro (1.12). Página SEM login: o que vale é o token do
// endereço. Fora dos buscadores, sem referrer e sem cache (next.config). Nada do paciente é lido:
// só o estado do link e o nome, o país e o idioma da clínica dona dele.
import type { Metadata } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import { IntakeForm } from '@/components/public/intake-form'
import { DEFAULT_LOCALE, LOCALES, type AppLocale } from '@/i18n/locale'
import { todayIn } from '@/lib/dates'
import { lookupIntakeLink } from '@/lib/patients/intake-lookup'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function IntakePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const link = await lookupIntakeLink(token)
  // O idioma é o da clínica do link, não o de quem estiver logado neste navegador.
  const locale: AppLocale =
    link && (LOCALES as readonly string[]).includes(link.locale)
      ? (link.locale as AppLocale)
      : DEFAULT_LOCALE
  const t = await getTranslations({ locale, namespace: 'intake' })
  const messages = (await import(`@/messages/${locale}.json`)).default
  const closed = !link ? 'link_invalid' : link.state === 'open' ? null : link.state

  return (
    <main lang={locale} className="mx-auto w-full max-w-lg px-4 py-8">
      <h1 className="text-2xl font-bold text-ink">{t('title')}</h1>
      {link ? (
        <p className="mt-1 mb-6 break-words text-muted-foreground">
          {t('intro', { clinic: link.clinic_name })}
        </p>
      ) : (
        <div className="mb-6" />
      )}
      {closed ? (
        <section className="flex flex-col gap-2" data-testid="intake-closed">
          <h2 className="text-lg font-bold text-ink">{t('closedTitle')}</h2>
          <p>{t(`closed.${closed}`)}</p>
          {link ? <p>{t('askAgain', { clinic: link.clinic_name })}</p> : null}
        </section>
      ) : (
        <NextIntlClientProvider
          locale={locale}
          messages={{
            intake: messages.intake,
            // Os rótulos do formulário são os mesmos do cadastro; o resto não vai ao navegador.
            patients: { form: messages.patients.form, errors: messages.patients.errors },
            shell: messages.shell,
          }}
        >
          <IntakeForm
            token={token}
            clinic={link!.clinic_name}
            country={link!.country}
            today={todayIn(link!.timezone)}
          />
        </NextIntlClientProvider>
      )}
    </main>
  )
}
