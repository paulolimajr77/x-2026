'use client'
import { CircleHelp, UserRound } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

const ITEM = 'h-auto min-h-9 w-full justify-start gap-2.5 px-2 max-desk:min-h-11'

/** Opções da conta no menu do usuário: Meu perfil e, se configurado, Ajuda e suporte. */
export function AccountMenuItems({
  onProfile,
  onSupport,
}: {
  onProfile: () => void
  /** Ausente: sem contato de suporte configurado, o item não aparece. */
  onSupport?: () => void
}) {
  const t = useTranslations('userMenu')
  return (
    <div className="flex flex-col gap-0.5 py-1">
      <Button asChild variant="ghost" className={ITEM}>
        <Link href="/configuracoes/meu-perfil" onClick={onProfile} data-testid="user-menu-profile">
          <UserRound aria-hidden="true" />
          {t('profile')}
        </Link>
      </Button>
      {onSupport ? (
        <Button
          type="button"
          variant="ghost"
          className={ITEM}
          data-testid="user-menu-support"
          onClick={onSupport}
        >
          <CircleHelp aria-hidden="true" />
          {t('support')}
        </Button>
      ) : null}
    </div>
  )
}
