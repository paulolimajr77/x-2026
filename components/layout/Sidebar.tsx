'use client'
import { Menu, PanelLeft } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Logo } from '@/components/brand/Logo'
import { ConnectionHealthDot } from '@/components/channels/ConnectionHealthDot'
import { Button } from '@/components/ui/button'
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import { NAV_GROUPS, type NavGroup } from '@/lib/nav'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { cn } from '@/lib/utils'
import { ClinicCard, type ShellOrg } from './ClinicCard'
import { useLiveConversationsBadge } from './LiveAlerts'
import { NAV_ICONS } from './nav-icons'
import type { SupportContacts } from '@/lib/account/support'
import type { ConnectionHealth } from '@/lib/channels/connection-health'
import { UserCard } from './UserCard'

export type SidebarItem = {
  key: string
  href: string
  label: string
  group: NavGroup
  /** Selo com número (ex.: conversas com mensagem nova). */
  badge?: number
  /** Conversas esperando uma pessoa (deixa o selo em cor de alerta). */
  waiting?: number
  /** Ponto de saúde das conexões (item Canais). */
  health?: ConnectionHealth
}

export type ShellUser = { name: string; roleName: string; support: SupportContacts | null }

const GROUP_TITLES = {
  main: null,
  care: 'groupCare',
  business: 'groupBusiness',
  ai: 'groupAi',
  settings: 'groupSettings',
} as const satisfies Record<NavGroup, string | null>

const isActive = (pathname: string, href: string) =>
  href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`)

// Item do menu nas medidas do desenho, com a marca lateral no ativo.
const ITEM = cn(
  'relative h-auto min-h-[38px] gap-[11px] overflow-visible rounded-lg px-2.5 font-medium max-desk:min-h-11',
  '[&_svg]:size-[18px] rail:h-auto! rail:w-full! rail:justify-center rail:p-0!',
  'data-active:bg-primary-soft data-active:font-bold data-active:text-primary-ink data-active:hover:bg-primary-soft data-active:hover:text-primary-ink',
  'data-active:before:absolute data-active:before:inset-y-[7px] data-active:before:-left-3 data-active:before:w-[7px] data-active:before:rounded-r-[10px] data-active:before:bg-brand',
)

// Título de grupo; no menu de ícones vira uma linha de separação.
const GROUP_TITLE = cn(
  'h-auto rounded-none px-2.5 pt-2 pb-0.5 text-[0.72em] font-bold tracking-[0.09em] text-muted-foreground uppercase',
  'rail:mx-2 rail:my-1 rail:mt-1 rail:border-t rail:p-0 rail:text-[0px] rail:opacity-100',
)

/**
 * Conteúdo do menu: o mesmo na coluna fixa (que no tablet, ou recolhida, mostra só ícones) e na
 * gaveta. Os itens já chegam filtrados por permissão e módulo (servidor).
 */
/** O selo ao lado do nome: ao vivo em Conversas (LiveAlerts), o valor do servidor nos outros. */
export function NavBadge({ item }: { item: SidebarItem }) {
  const t = useTranslations('notices')
  const live = useLiveConversationsBadge()
  const conversations = item.key === 'conversations'
  const unread = (conversations ? live?.unread : undefined) ?? item.badge ?? 0
  const waiting = (conversations ? live?.waiting : undefined) ?? item.waiting ?? 0
  if (!unread && !waiting) return null
  const label = waiting > 0 ? t('badgeWaiting', { unread, waiting }) : t('badge', { unread })
  return (
    <span
      data-testid={`nav-badge-${item.key}`}
      data-waiting={waiting > 0 ? 'true' : undefined}
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'min-w-5 rounded-full px-1.5 text-center text-xs font-bold rail:absolute rail:-top-0.5 rail:-right-1 rail:min-w-4 rail:px-1 rail:text-[0.65rem]',
        waiting > 0 ? 'bg-danger text-white' : 'bg-primary text-primary-foreground',
      )}
    >
      {unread > 99 ? '99+' : unread}
    </span>
  )
}

export function MenuContent({
  items,
  org,
  orgs,
  user,
  rail = false,
  inDrawer = false,
  onCollapse,
  onExpand,
  onOpenFull,
  onNavigate,
}: {
  items: SidebarItem[]
  org: ShellOrg
  orgs: ActiveOrg[]
  user: ShellUser
  /** Menu só de ícones (liga as dicas ao passar o mouse). */
  rail?: boolean
  inDrawer?: boolean
  onCollapse?: () => void
  onExpand?: () => void
  onOpenFull?: () => void
  onNavigate?: () => void
}) {
  const t = useTranslations('shell')
  const pathname = usePathname()

  return (
    <nav aria-label={t('mainMenu')} className="flex h-full min-h-0 flex-col">
      <SidebarHeader className="gap-2.5 px-3 pt-3.5 pb-2.5">
        <div className="flex min-w-0 items-center justify-between gap-1 rail:flex-col rail:justify-center rail:gap-2.5">
          <Logo className="rail:hidden" />
          <Logo showName={false} className="hidden rail:inline-flex" />
          {inDrawer ? null : (
            <>
              {/* Computador: um botão só para recolher e expandir; o foco do teclado fica nele. */}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="max-desk:hidden"
                aria-label={rail ? t('expandMenu') : t('collapseMenu')}
                title={rail ? t('expandMenu') : t('collapseMenu')}
                onClick={rail ? onExpand : onCollapse}
              >
                <PanelLeft aria-hidden="true" />
              </Button>
              {/* Tablet: abre o menu inteiro por cima. */}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="hidden max-desk:inline-flex"
                aria-label={t('openFullMenu')}
                aria-haspopup="dialog"
                title={t('openFullMenu')}
                onClick={onOpenFull}
              >
                <Menu aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
        <ClinicCard org={org} orgs={orgs} />
      </SidebarHeader>

      <SidebarContent className="gap-px rail:overflow-x-hidden rail:overflow-y-auto">
        {NAV_GROUPS.map((group) => {
          const list = items.filter((i) => i.group === group)
          if (list.length === 0) return null
          const title = GROUP_TITLES[group]
          return (
            <SidebarGroup key={group} className="px-3 py-0">
              {title ? (
                <SidebarGroupLabel className={GROUP_TITLE}>{t(title)}</SidebarGroupLabel>
              ) : null}
              <SidebarMenu className="gap-px">
                {list.map((item) => {
                  const active = isActive(pathname, item.href)
                  const Icon = NAV_ICONS[item.key]
                  return (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={rail && !inDrawer ? item.label : undefined}
                        className={ITEM}
                      >
                        <Link
                          href={item.href}
                          onClick={onNavigate}
                          aria-current={active ? 'page' : undefined}
                          data-testid={`nav-${item.key}`}
                        >
                          {Icon ? (
                            <Icon
                              aria-hidden="true"
                              strokeWidth={1.8}
                              className={cn(group === 'ai' && 'text-ai')}
                            />
                          ) : null}
                          <span className="flex-1 truncate rail:sr-only">{item.label}</span>
                          {item.health ? (
                            <ConnectionHealthDot orgId={org.id} health={item.health} />
                          ) : null}
                          <NavBadge item={item} />
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroup>
          )
        })}
      </SidebarContent>

      <SidebarFooter className="px-3 pt-2 pb-3.5">
        <UserCard
          name={user.name}
          roleName={user.roleName}
          account={{ support: user.support }}
          onNavigate={onNavigate}
        />
      </SidebarFooter>
    </nav>
  )
}
