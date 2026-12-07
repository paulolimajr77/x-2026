import type { Metadata } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { Figtree, Sora } from 'next/font/google'
import { ZodJitless } from '@/components/layout/ZodJitless'
import { TooltipProvider } from '@/components/ui/tooltip'
import './globals.css'
// Liga a clínica ativa às checagens de permissão e módulo (só servidor).
import '@/lib/tenancy/bootstrap'

// Letras do desenho: Figtree no texto, Sora nos títulos.
const figtree = Figtree({ subsets: ['latin'], variable: '--font-figtree' })
const sora = Sora({ subsets: ['latin'], variable: '--font-sora' })

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app')

  return { title: t('name'), description: t('description') }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale()

  return (
    // Na área logada, a aparência da clínica entra neste elemento antes de o React assumir
    // (components/layout/RootAppearance); a diferença é esperada.
    <html lang={locale} className={`${figtree.variable} ${sora.variable}`} suppressHydrationWarning>
      <body className="antialiased">
        <ZodJitless />
        <NextIntlClientProvider>
          <TooltipProvider>{children}</TooltipProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
