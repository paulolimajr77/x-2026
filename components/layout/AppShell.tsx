'use client'
import { Menu } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Sidebar, SidebarProvider, useSidebar } from '@/components/ui/sidebar'
import { useViewport } from '@/hooks/use-viewport'
import { LiveAlerts } from './LiveAlerts'
import type { Theme } from '@/lib/appearance/color'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { ShellOrg } from './ClinicCard'
import { MenuContent, type ShellUser, type SidebarItem } from './Sidebar'
import { ThemeToggle } from './ThemeToggle'
import { CONTENT_ID, useDrawerFocus } from './use-drawer-focus'

// Preferência de quem usa este navegador (menu recolhido no computador). Sem armazenamento
// (janela privativa, bloqueio), vale só até recarregar a página.
const STORAGE_KEY = 'clinic-ai:menu-collapsed'
const listeners = new Set<() => void>()
let memory: boolean | null = null

function readCollapsed() {
  if (memory !== null) return memory
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writeCollapsed(value: boolean) {
  memory = value
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // Só deixa de ser lembrado.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

type ShellProps = {
  items: SidebarItem[]
  org: ShellOrg
  orgs: ActiveOrg[]
  user: ShellUser
  /** Tema que está na tela (o da clínica ou o escolhido neste navegador). */
  theme: Theme
  children: React.ReactNode
}

/**
 * Casca da área logada. Computador: menu completo, que pode recolher para ícones. Tablet: menu
 * só de ícones, com botão que abre o menu inteiro por cima. Celular: menu escondido, aberto pelo
 * hambúrguer do topo.
 */
export function AppShell(props: ShellProps) {
  const viewport = useViewport()
  const preference = useSyncExternalStore(subscribe, readCollapsed, () => false)
  const open = viewport === 'desktop' && !preference
  const setOpen = useCallback((next: boolean) => writeCollapsed(!next), [])

  return (
    <SidebarProvider open={open} onOpenChange={setOpen}>
      <Shell {...props} />
    </SidebarProvider>
  )
}

function Shell({ items, org, orgs, user, theme, children }: ShellProps) {
  const t = useTranslations('shell')
  const pathname = usePathname()
  const viewport = useViewport()
  const { state, setOpen, openMobile, setOpenMobile } = useSidebar()
  const { remember, restore } = useDrawerFocus()

  // Navegou, trocou de clínica ou a janela mudou de tamanho: a gaveta fecha.
  useEffect(() => {
    setOpenMobile(false)
  }, [pathname, viewport, org.id, setOpenMobile])

  const openDrawer = () => {
    remember()
    setOpenMobile(true)
  }
  const menu = { items, org, orgs, user }

  const conversations = items.find((i) => i.key === 'conversations')
  // Largura do menu que o aviso desvia: aberto, de ícones ou (celular) nenhuma.
  const menuWidth =
    viewport === 'mobile'
      ? '0px'
      : viewport === 'desktop' && state === 'expanded'
        ? '17.5em'
        : '72px'

  return (
    <LiveAlerts
      orgId={org.id}
      canView={conversations !== undefined}
      initial={{ unread: conversations?.badge ?? 0, waiting: conversations?.waiting ?? 0 }}
      menuWidth={menuWidth}
    >
      <Sidebar
        collapsible="icon"
        data-testid="sidebar-desktop"
        drawer={{
          title: t('mainMenu'),
          closeLabel: t('closeMenu'),
          onCloseAutoFocus: restore,
          content: <MenuContent {...menu} inDrawer onNavigate={() => setOpenMobile(false)} />,
        }}
      >
        <MenuContent
          {...menu}
          rail={state === 'collapsed'}
          onCollapse={() => setOpen(false)}
          onExpand={() => setOpen(true)}
          onOpenFull={openDrawer}
        />
      </Sidebar>

      <div id={CONTENT_ID} tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
        <div className="flex items-center gap-2.5 border-b bg-card px-3.5 py-2.5 tab:hidden print:hidden">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('openMenu')}
            aria-expanded={openMobile}
            aria-haspopup="dialog"
            onClick={openDrawer}
          >
            <Menu aria-hidden="true" />
          </Button>
          <span className="min-w-0 flex-1 truncate font-bold" data-testid="topbar-clinic-name">
            {org.name}
          </span>
          <ThemeToggle theme={theme} />
        </div>
        {/* Topo do computador e do tablet: por ora, só a troca de tema. */}
        <div
          data-testid="topbar"
          className="flex items-center justify-end gap-3 border-b bg-card px-7 py-2.5 max-desk:px-3.5 max-tab:hidden print:hidden"
        >
          <ThemeToggle theme={theme} />
        </div>
        <div className="flex flex-1 flex-col">{children}</div>
      </div>
    </LiveAlerts>
  )
}
