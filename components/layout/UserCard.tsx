'use client'
import { Ellipsis } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { AccountMenuItems } from '@/components/account/AccountMenu'
import { SupportDialog } from '@/components/account/SupportDialog'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { SupportContacts } from '@/lib/account/support'
import { logout } from '@/lib/auth/actions'
import { cn } from '@/lib/utils'
import { ShellAvatar } from './ClinicCard'

function LogoutButton({ className }: { className?: string }) {
  const t = useTranslations('header')
  return (
    <form action={logout} className="flex-none">
      <button
        type="submit"
        className={cn(
          // Até 1100 px o alvo de toque tem 44 px; as margens negativas não deixam a linha crescer.
          'cursor-pointer rounded-sm font-semibold underline underline-offset-3 hover:text-ink max-desk:-mx-1 max-desk:-my-3 max-desk:min-h-11 max-desk:min-w-11',
          className,
        )}
      >
        {t('logout')}
      </button>
    </form>
  )
}

type Account = { support: SupportContacts | null }

function MenuPopover({
  name,
  roleName,
  account,
  onNavigate,
  onSupport,
  trigger,
}: {
  name: string
  roleName: string
  account?: Account
  onNavigate?: () => void
  onSupport: () => void
  trigger: React.ReactNode
}) {
  const t = useTranslations('shell')
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {trigger}
      <PopoverContent
        side="right"
        align="end"
        aria-label={t('userMenu', { name })}
        className="w-60 gap-0.5 p-3"
      >
        <p className="truncate font-bold">{name}</p>
        <p className="truncate text-[0.86em] text-muted-foreground">{roleName}</p>
        {account ? (
          <AccountMenuItems
            onProfile={() => {
              setOpen(false)
              onNavigate?.()
            }}
            onSupport={
              account.support
                ? () => {
                    setOpen(false)
                    onSupport()
                  }
                : undefined
            }
          />
        ) : null}
        <LogoutButton className="min-h-9 px-2 text-left max-desk:m-0" />
      </PopoverContent>
    </Popover>
  )
}

/**
 * Quem está logado: nome, perfil na clínica ativa, "Sair" e, na área da clínica, o menu do
 * usuário (Meu perfil, Ajuda e suporte). No menu de ícones, só o avatar, que abre o menu.
 */
export function UserCard({
  name,
  roleName,
  account,
  onNavigate,
}: {
  name: string
  roleName: string
  /** Só na área da clínica: a administração da plataforma não tem Meu perfil. */
  account?: Account
  onNavigate?: () => void
}) {
  const t = useTranslations('shell')
  const [help, setHelp] = useState(false)
  const menu = { name, roleName, account, onNavigate, onSupport: () => setHelp(true) }

  return (
    <div data-testid="user-card">
      <div className="flex min-h-[52px] min-w-0 items-center gap-2.5 px-2.5 rail:hidden">
        <ShellAvatar name={name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold" data-testid="user-name" title={name}>
            {name}
          </p>
          <div className="flex min-w-0 items-center gap-1 text-[0.86em] text-muted-foreground">
            {roleName ? (
              <>
                <span className="truncate">{roleName}</span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            <LogoutButton />
          </div>
        </div>
        {account ? (
          <MenuPopover
            {...menu}
            trigger={
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="flex-none max-desk:size-11"
                  aria-label={t('userMenu', { name })}
                  data-testid="user-menu-trigger"
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </PopoverTrigger>
            }
          />
        ) : null}
      </div>
      <div className="hidden justify-center rail:flex">
        <MenuPopover
          {...menu}
          trigger={
            <PopoverTrigger
              type="button"
              aria-label={t('userMenu', { name })}
              title={name}
              data-testid="user-menu-rail"
              className="flex size-11 cursor-pointer items-center justify-center rounded-lg hover:bg-muted"
            >
              <ShellAvatar name={name} />
            </PopoverTrigger>
          }
        />
      </div>
      {help && account?.support ? (
        <SupportDialog contacts={account.support} onClose={() => setHelp(false)} />
      ) : null}
    </div>
  )
}
