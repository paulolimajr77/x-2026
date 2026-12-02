'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'

export type SidebarItem = {
  key: string
  href: string
  label: string
  group: 'main' | 'ai' | 'settings'
}

const isActive = (pathname: string, href: string) =>
  href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`)

/** Menu lateral. Os itens já chegam filtrados por permissão e módulo (servidor). */
export function Sidebar({
  items,
  clinicName,
  onNavigate,
}: {
  items: SidebarItem[]
  clinicName: string
  onNavigate?: () => void
}) {
  const t = useTranslations('shell')
  const pathname = usePathname()
  const groups: { id: SidebarItem['group']; title?: string }[] = [
    { id: 'main' },
    { id: 'ai', title: t('groupAi') },
    { id: 'settings' },
  ]

  return (
    <nav aria-label={t('mainMenu')} className="flex h-full flex-col gap-4 overflow-y-auto p-3">
      <div className="px-2 pt-1 pb-2 text-sm font-semibold text-brand">{clinicName}</div>
      {groups.map(({ id, title }) => {
        const list = items.filter((i) => i.group === id)
        if (list.length === 0) return null
        return (
          <div key={id} className="flex flex-col gap-1">
            {title ? (
              <div className="px-2 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {title}
              </div>
            ) : null}
            {list.map((item) => {
              const active = isActive(pathname, item.href)
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`nav-${item.key}`}
                  className={cn(
                    'rounded-md px-2 py-2 text-sm text-ink hover:bg-accent',
                    active && 'bg-primary-soft font-medium text-primary-ink hover:bg-primary-soft',
                  )}
                >
                  {item.label}
                </Link>
              )
            })}
          </div>
        )
      })}
    </nav>
  )
}
