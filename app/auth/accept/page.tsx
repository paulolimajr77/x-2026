import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { acceptEmailLink } from '@/lib/auth/accept'
import { parseAcceptParams } from '@/lib/auth/accept-params'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Página intermediária: só mostra o botão. O token só é gasto no clique (ação acceptEmailLink),
// nunca ao abrir a página: robôs de e-mail não gastam o convite.
export default async function AcceptPage({ searchParams }: Props) {
  const t = await getTranslations('accept')
  const sp = await searchParams
  const parsed = parseAcceptParams(sp.token_hash, sp.type, sp.org)

  if (!parsed) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
        <p role="alert" className="text-sm text-destructive" data-testid="accept-invalid">
          {t('invalid')}
        </p>
        <Link href="/login" className="mt-4 text-sm text-brand hover:underline">
          {t('toLogin')}
        </Link>
      </main>
    )
  }

  const description = {
    invite: t('descriptionInvite'),
    recovery: t('descriptionRecovery'),
    magiclink: t('descriptionMagiclink'),
  }[parsed.type]

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      <form action={acceptEmailLink} className="mt-6">
        <input type="hidden" name="token_hash" value={parsed.tokenHash} />
        <input type="hidden" name="type" value={parsed.type} />
        {parsed.org && <input type="hidden" name="org" value={parsed.org} />}
        <button
          type="submit"
          data-testid="accept-continue"
          className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground"
        >
          {t('button')}
        </button>
      </form>
    </main>
  )
}
