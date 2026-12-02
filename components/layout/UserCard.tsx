'use client'
import { useTranslations } from 'next-intl'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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

/** Quem está logado: nome, perfil na clínica ativa e "Sair". No menu de ícones, só o avatar. */
export function UserCard({ name, roleName }: { name: string; roleName: string }) {
  const t = useTranslations('shell')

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
      </div>
      <div className="hidden justify-center rail:flex">
        <Popover>
          <PopoverTrigger
            type="button"
            aria-label={t('userMenu', { name })}
            title={name}
            className="flex size-11 cursor-pointer items-center justify-center rounded-lg hover:bg-muted"
          >
            <ShellAvatar name={name} />
          </PopoverTrigger>
          <PopoverContent
            side="right"
            align="end"
            aria-label={t('userMenu', { name })}
            className="w-60 gap-0.5 p-3"
          >
            <p className="truncate font-bold">{name}</p>
            <p className="truncate text-[0.86em] text-muted-foreground">{roleName}</p>
            <LogoutButton className="min-h-9 text-left max-desk:m-0" />
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
