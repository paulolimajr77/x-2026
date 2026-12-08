'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useRef } from 'react'
import { RowMenu } from '@/components/layout/RowMenu'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { PanelFocus, ReturnRow } from './return-panel'

export type Actions = {
  canSchedule: boolean
  canWrite: boolean
  onSelect: (row: ReturnRow) => void
  onFocus: (section: PanelFocus['section']) => void
  onSchedule: (row: ReturnRow) => void
}

/** Menu "…" da linha ou do cartão: as ações do paciente, como no painel. */
export function RowActions({
  row,
  open,
  onOpenChange,
  actions,
}: {
  row: ReturnRow
  open: boolean
  onOpenChange: (open: boolean) => void
  actions: Actions
}) {
  const t = useTranslations('patients.return')
  // Registrar contato e marcar retorno levam o foco ao painel: o menu não o puxa de volta.
  const focusPanel = useRef<'register' | 'next' | null>(null)
  return (
    <RowMenu
      label={t('rowMenu', { name: row.name })}
      testId="return-row-menu"
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={(event) => {
        const section = focusPanel.current
        if (!section) return
        focusPanel.current = null
        event.preventDefault()
        actions.onFocus(section)
      }}
    >
      {row.whatsappHref ? (
        <DropdownMenuItem asChild>
          <a href={row.whatsappHref} target="_blank" rel="noopener noreferrer">
            {t('panel.whatsapp')}
          </a>
        </DropdownMenuItem>
      ) : null}
      {row.phoneHref ? (
        <DropdownMenuItem asChild>
          <a href={row.phoneHref}>{t('panel.call')}</a>
        </DropdownMenuItem>
      ) : null}
      {actions.canWrite ? (
        <>
          <DropdownMenuItem
            onSelect={() => {
              focusPanel.current = 'register'
              actions.onSelect(row)
            }}
          >
            {t('menu.register')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              focusPanel.current = 'next'
              actions.onSelect(row)
            }}
          >
            {t('menu.markNext')}
          </DropdownMenuItem>
        </>
      ) : null}
      {actions.canSchedule ? (
        <DropdownMenuItem onSelect={() => actions.onSchedule(row)}>
          {t('menu.schedule')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem asChild>
        <Link href={`/pacientes/${row.id}`}>{t('menu.record')}</Link>
      </DropdownMenuItem>
    </RowMenu>
  )
}
