import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { AuthCard } from '@/components/auth/AuthCard'
import { AuthLink } from '@/components/auth/AuthLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { acceptEmailLink } from '@/lib/auth/accept'
import { parseAcceptParams } from '@/lib/auth/accept-params'
import { emailLinkUsable, refusedLinkPath } from '@/lib/auth/signed-link'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

// Página intermediária: só mostra o botão. O token só é gasto no clique (ação acceptEmailLink),
// nunca ao abrir a página: robôs de e-mail não gastam o convite.
export default async function AcceptPage({ searchParams }: Props) {
  const t = await getTranslations('accept')
  const sp = await searchParams
  const parsed = parseAcceptParams(sp.token_hash, sp.type, sp.org)

  // Link inválido: sem botão para pedir outro. A recuperação de senha não ativa um convite; quem
  // foi convidado precisa do reenvio pela clínica.
  if (!parsed) {
    return (
      <AuthCard title={t('invalidTitle')}>
        <Alert variant="danger" data-testid="accept-invalid">
          {t('invalid')}
        </Alert>
        <p className="text-center break-words text-muted-foreground">{t('invalidHelp')}</p>
        <AuthLink href="/login">{t('toLogin')}</AuthLink>
      </AuthCard>
    )
  }

  // Troca de senha com mais de 1 hora (ou prazo adulterado): "O link expirou"; link de entrada
  // vencido: pedir à clínica. Abrir a página não gasta o token; a ação confere de novo antes do
  // clique gastar (1.32-F).
  if (!emailLinkUsable(parsed.tokenHash, parsed.type, sp.exp, sp.sig)) {
    redirect(refusedLinkPath(parsed.type))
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
        {typeof sp.exp === 'string' && <input type="hidden" name="exp" value={sp.exp} />}
        {typeof sp.sig === 'string' && <input type="hidden" name="sig" value={sp.sig} />}
        <Button type="submit" data-testid="accept-continue" className="w-full">
          {t('button')}
        </Button>
      </form>
    </AuthCard>
  )
}
