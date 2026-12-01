'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { Sidebar, type SidebarItem } from './Sidebar'

/**
 * Casca da área logada: menu lateral fixo a partir de 768 px; abaixo disso vira gaveta
 * aberta pelo botão do topo (Esc fecha e o foco volta ao botão). `header` é o cabeçalho
 * (clínica ativa, troca de clínica, sair), montado no servidor.
 */
export function AppShell({
  items,
  clinicName,
  header,
  children,
}: {
  items: SidebarItem[]
  clinicName: string
  header: React.ReactNode
  children: React.ReactNode
}) {
  const t = useTranslations('shell')
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        toggleRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    drawerRef.current?.querySelector<HTMLElement>('a, button')?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="flex min-h-screen">
      <aside
        className="hidden w-60 shrink-0 border-r bg-card md:block"
        data-testid="sidebar-desktop"
      >
        <div className="sticky top-0 h-screen">
          <Sidebar items={items} clinicName={clinicName} />
        </div>
      </aside>

      {open ? (
        <div className="fixed inset-0 z-40 md:hidden" data-testid="drawer">
          <button
            type="button"
            aria-label={t('closeMenu')}
            className="absolute inset-0 bg-ink/50"
            onClick={() => {
              setOpen(false)
              toggleRef.current?.focus()
            }}
          />
          <div ref={drawerRef} className="relative h-full w-64 max-w-[85%] bg-card shadow-xl">
            <Sidebar items={items} clinicName={clinicName} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center border-b bg-card">
          <button
            ref={toggleRef}
            type="button"
            aria-label={t('openMenu')}
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="ml-3 rounded-md border px-3 py-1 text-sm md:hidden"
          >
            ☰
          </button>
          <div className="min-w-0 flex-1">{header}</div>
        </div>
        <div className="flex-1">{children}</div>
      </div>
    </div>
  )
}
