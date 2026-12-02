'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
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

/** Menu interno de Configurações. Os grupos já chegam filtrados por permissão (servidor). */
export function SettingsNav({ groups, label }: { groups: SettingsNavGroupView[]; label: string }) {
  const pathname = usePathname()
  return (
    <nav aria-label={label} className="flex flex-col gap-4" data-testid="settings-nav">
      {groups.map((g) => (
        <div key={g.group} className="flex flex-col gap-1">
          <div className="px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {g.title}
          </div>
          {g.items.map((item) => {
            const active = isActive(pathname, item.href)
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                data-testid={`settings-nav-${item.key}`}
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
      ))}
    </nav>
  )
}
