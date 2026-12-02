import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { AuthCard } from '@/components/auth/AuthCard'
import { AuthLink } from '@/components/auth/AuthLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
      <AuthCard title={t('invalidTitle')}>
        <Alert variant="danger" data-testid="accept-invalid">
          {t('invalid')}
        </Alert>
        <Button asChild className="w-full">
          <Link href="/login/recuperar">{t('requestNew')}</Link>
        </Button>
        <AuthLink href="/login">{t('toLogin')}</AuthLink>
      </AuthCard>
    )
  }

  const description = {
    invite: t('descriptionInvite'),
    recovery: t('descriptionRecovery'),
    magiclink: t('descriptionMagiclink'),
  }[parsed.type]

  return (
    <AuthCard title={t('title')} subtitle={description}>
      <form action={acceptEmailLink}>
        <input type="hidden" name="token_hash" value={parsed.tokenHash} />
        <input type="hidden" name="type" value={parsed.type} />
        {parsed.org && <input type="hidden" name="org" value={parsed.org} />}
        <Button type="submit" data-testid="accept-continue" className="w-full">
          {t('button')}
        </Button>
      </form>
    </AuthCard>
  )
}
