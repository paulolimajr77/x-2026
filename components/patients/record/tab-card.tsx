'use client'
// O cartão das abas da ficha (1.37b): contagem à esquerda, ação principal e "…" à direita, e a
// lista por baixo, presa às bordas do cartão.
import type { ReactNode } from 'react'

export function RecordTabCard({
  title,
  actions,
  menu,
  children,
}: {
  title?: ReactNode
  actions?: ReactNode
  menu?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card" data-testid="record-tab-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">{title}</div>
        <div className="ml-auto flex gap-2.5 max-tab:ml-0 max-tab:w-full">
          {actions}
          {menu}
        </div>
      </div>
      {children}
    </section>
  )
}
