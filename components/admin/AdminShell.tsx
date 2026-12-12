'use client'
import { House, Menu, MessageCircle, QrCode, Sparkles, Users, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect } from 'react'
import { Logo } from '@/components/brand/Logo'
import { CONTENT_ID, useDrawerFocus } from '@/components/layout/use-drawer-focus'
import { UserCard } from '@/components/layout/UserCard'
import { Button } from '@/components/ui/button'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from '@/components/ui/sidebar'
import { useViewport } from '@/hooks/use-viewport'
import { cn } from '@/lib/utils'

type Item = {
  key: 'dashboard' | 'clinics' | 'email' | 'ai' | 'waha'
  href: string
  icon: LucideIcon
}
// Só o que funciona: cobrança, uso, saúde e os demais entram com as próprias telas.
const GROUPS: { title: 'operation' | 'installation'; items: Item[] }[] = [
  {
    title: 'operation',
    items: [
      { key: 'dashboard', href: '/admin', icon: House },
      { key: 'clinics', href: '/admin/clinics', icon: Users },
    ],
  },
  {
    title: 'installation',
    items: [
      { key: 'email', href: '/admin/email', icon: MessageCircle },
      { key: 'ai', href: '/admin/ia', icon: Sparkles },
      { key: 'waha', href: '/admin/waha', icon: QrCode },
    ],
  },
]

const isActive = (pathname: string, href: string) =>
  href === '/admin' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)

// Mesmas medidas do menu da clínica.
const ITEM = cn(
  'relative h-auto min-h-[38px] gap-[11px] overflow-visible rounded-lg px-2.5 font-medium max-desk:min-h-11',
  '[&_svg]:size-[18px] rail:h-auto! rail:w-full! rail:justify-center rail:p-0!',
  'data-active:bg-primary-soft data-active:font-bold data-active:text-primary-ink data-active:hover:bg-primary-soft data-active:hover:text-primary-ink',
  'data-active:before:absolute data-active:before:inset-y-[7px] data-active:before:-left-3 data-active:before:w-[7px] data-active:before:rounded-r-[10px] data-active:before:bg-brand',
)
const GROUP_TITLE = cn(
  'h-auto rounded-none px-2.5 pt-2 pb-0.5 text-[0.72em] font-bold tracking-[0.09em] text-muted-foreground uppercase',
  'rail:mx-2 rail:my-1 rail:mt-1 rail:border-t rail:p-0 rail:text-[0px] rail:opacity-100',
)

/** Selo âmbar do desenho: avisa, nos dois temas, que a tela não é a de uma clínica. */
function PlatformBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-block w-fit flex-none rounded-md bg-[#e9b949] px-[9px] py-[3px] text-[0.74em] font-extrabold tracking-[0.05em] text-[#141414] uppercase">
      {children}
    </span>
  )
}

function AdminMenu({
  userName,
  rail,
  inDrawer = false,
  onOpenFull,
  onNavigate,
}: {
  userName: string
  rail?: boolean
  inDrawer?: boolean
  onOpenFull?: () => void
  onNavigate?: () => void
}) {
  const t = useTranslations('admin')
  const tEmail = useTranslations('adminEmail')
  const tAi = useTranslations('adminAi')
  const tWaha = useTranslations('adminWaha')
  const tShell = useTranslations('shell')
  const pathname = usePathname()
  const label = (key: Item['key']) => {
    if (key === 'email') return tEmail('nav')
    if (key === 'ai') return tAi('nav')
    return key === 'waha' ? tWaha('nav') : t(key)
  }

  return (
    <nav aria-label={t('menu')} className="flex h-full min-h-0 flex-col">
      <SidebarHeader className="px-3 pt-3.5 pb-2.5">
        <div className="flex min-w-0 items-center justify-between gap-1 rail:flex-col rail:justify-center rail:gap-2.5">
          <div className="flex min-w-0 flex-col gap-1 rail:hidden">
            <Logo />
            <PlatformBadge>{t('platform')}</PlatformBadge>
          </div>
          <Logo showName={false} className="hidden rail:inline-flex" />
          {inDrawer ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="hidden max-desk:inline-flex"
              aria-label={tShell('openFullMenu')}
              title={tShell('openFullMenu')}
              aria-haspopup="dialog"
              onClick={onOpenFull}
            >
              <Menu aria-hidden="true" />
            </Button>
          )}
        </div>
      </SidebarHeader>
      <SidebarContent className="gap-px rail:overflow-x-hidden rail:overflow-y-auto">
        {GROUPS.map((group) => (
          <SidebarGroup key={group.title} className="px-3 py-0">
            <SidebarGroupLabel className={GROUP_TITLE}>{t(group.title)}</SidebarGroupLabel>
            <SidebarMenu className="gap-px">
              {group.items.map((item) => {
                const active = isActive(pathname, item.href)
                const Icon = item.icon
                return (
                  <SidebarMenuItem key={item.key}>
                    <SidebarMenuButton
                      asChild
                      isActive={active}
                      tooltip={rail && !inDrawer ? label(item.key) : undefined}
                      className={ITEM}
                    >
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        data-testid={`admin-nav-${item.key}`}
                      >
                        <Icon aria-hidden="true" strokeWidth={1.8} />
                        <span className="flex-1 truncate rail:sr-only">{label(item.key)}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="px-3 pt-2 pb-3.5">
        <UserCard name={userName} roleName={t('roleName')} />
      </SidebarFooter>
    </nav>
  )
}

function Shell({ userName, children }: { userName: string; children: React.ReactNode }) {
  const t = useTranslations('admin')
  const tShell = useTranslations('shell')
  const pathname = usePathname()
  const viewport = useViewport()
  const { state, openMobile, setOpenMobile } = useSidebar()
  const { remember, restore } = useDrawerFocus()

  // Navegou ou a janela mudou de tamanho: a gaveta fecha.
  useEffect(() => {
    setOpenMobile(false)
  }, [pathname, viewport, setOpenMobile])

  const openDrawer = () => {
    remember()
    setOpenMobile(true)
  }

  return (
    <>
      <Sidebar
        collapsible="icon"
        data-testid="sidebar-desktop"
        drawer={{
          title: t('menu'),
          closeLabel: tShell('closeMenu'),
          onCloseAutoFocus: restore,
          content: (
            <AdminMenu userName={userName} inDrawer onNavigate={() => setOpenMobile(false)} />
          ),
        }}
      >
        <AdminMenu userName={userName} rail={state === 'collapsed'} onOpenFull={openDrawer} />
      </Sidebar>
      <div id={CONTENT_ID} tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-7 py-2.5 max-tab:px-3.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="tab:hidden"
            aria-label={tShell('openMenu')}
            aria-expanded={openMobile}
            aria-haspopup="dialog"
            onClick={openDrawer}
          >
            <Menu aria-hidden="true" />
          </Button>
          <PlatformBadge>{t('modeBadge')}</PlatformBadge>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground max-tab:order-last max-tab:basis-full">
            {t('modeNotice')}
          </p>
          <Button asChild variant="outline" className="max-tab:ml-auto">
            <Link href="/">{t('exitToClinic')}</Link>
          </Button>
        </header>
        <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
          {children}
        </main>
      </div>
    </>
  )
}

/**
 * Casca da administração da plataforma: menu lateral (completo no computador, de ícones no
 * tablet, gaveta no celular) e a faixa "Modo plataforma" com a saída para a clínica.
 */
export function AdminShell(props: { userName: string; children: React.ReactNode }) {
  const viewport = useViewport()
  return (
    <SidebarProvider open={viewport === 'desktop'} onOpenChange={() => {}}>
      <Shell {...props} />
    </SidebarProvider>
  )
}
