'use client'
import { Menu, XIcon } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useDrawerFocus } from '@/components/layout/use-drawer-focus'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useViewport } from '@/hooks/use-viewport'
import { cn } from '@/lib/utils'

export type SettingsNavGroupView = {
  group: string
  title: string
  items: { key: string; href: string; label: string }[]
}

const isActive = (pathname: string, href: string) =>
  href === '/configuracoes'
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`)

/** Lista do submenu. Os grupos já chegam filtrados por permissão (servidor). */
export function SettingsNav({
  groups,
  label,
  onNavigate,
}: {
  groups: SettingsNavGroupView[]
  label: string
  onNavigate?: () => void
}) {
  const pathname = usePathname()
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5" data-testid="settings-nav">
      {groups.map((g) => (
        <div key={g.group} className="flex flex-col gap-0.5">
          <div className="px-2.5 pt-2 pb-0.5 text-[0.72em] font-bold tracking-[0.09em] text-muted-foreground uppercase">
            {g.title}
          </div>
          {g.items.map((item) => {
            const active = isActive(pathname, item.href)
            return (
              <Link
                key={item.key}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                data-testid={`settings-nav-${item.key}`}
                className={cn(
                  'relative flex min-h-[38px] items-center rounded-lg px-2.5 py-1.5 font-medium text-ink max-desk:min-h-11',
                  active
                    ? 'bg-primary-soft font-bold text-primary-ink before:absolute before:inset-y-[7px] before:-left-3 before:w-[7px] before:rounded-r-[10px] before:bg-primary'
                    : 'hover:bg-card max-desk:hover:bg-muted',
                )}
              >
                {item.label}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

/**
 * Submenu de Configurações: no computador, coluna fixa colada ao menu principal; até 1100 px,
 * o botão "Menu de configurações" abre o mesmo submenu num painel por cima da tela.
 */
export function SettingsMenu({ groups, title }: { groups: SettingsNavGroupView[]; title: string }) {
  const t = useTranslations('settingsNav')
  const pathname = usePathname()
  const viewport = useViewport()
  const [open, setOpen] = useState(false)
  const { remember, restore } = useDrawerFocus()

  // Navegou ou a janela mudou de tamanho: o painel fecha (ajuste durante a renderização).
  const place = `${viewport}|${pathname}`
  const [lastPlace, setLastPlace] = useState(place)
  if (place !== lastPlace) {
    setLastPlace(place)
    setOpen(false)
  }

  return (
    <>
      <aside className="hidden w-[15.5em] flex-none border-r bg-muted desk:block">
        <div className="sticky top-0 max-h-svh overflow-y-auto px-3 py-[18px]">
          <p className="px-2.5 pb-1.5 font-heading text-[1.1em] font-semibold">{title}</p>
          <SettingsNav groups={groups} label={t('menuLabel')} />
        </div>
      </aside>

      <div className="px-7 pt-6 max-tab:px-3.5 max-tab:pt-4 desk:hidden">
        <Button
          type="button"
          variant="outline"
          data-testid="settings-menu-button"
          aria-haspopup="dialog"
          aria-expanded={open}
          className="min-h-11"
          onClick={() => {
            remember()
            setOpen(true)
          }}
        >
          <Menu aria-hidden="true" />
          {t('openMenu')}
        </Button>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          data-testid="settings-drawer"
          aria-modal="true"
          aria-describedby={undefined}
          onCloseAutoFocus={restore}
          className="overflow-y-auto px-3 py-[18px] data-[side=left]:w-[min(320px,86vw)] data-[side=left]:tab:w-[320px]"
        >
          <div className="flex items-center justify-between gap-3 pb-1.5 pl-2.5">
            <SheetTitle className="text-[1.1em]">{title}</SheetTitle>
            <SheetClose asChild>
              <Button variant="ghost" size="icon" aria-label={t('closeMenu')}>
                <XIcon aria-hidden="true" />
              </Button>
            </SheetClose>
          </div>
          <SettingsNav groups={groups} label={t('menuLabel')} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  )
}
