'use client'
import { useTranslations } from 'next-intl'
import { useId, useRef } from 'react'
import { useFocusTrap } from './use-focus-trap'

/**
 * Painel que desliza da direita, com fundo escurecido e rodapé fixo (Cancelar / ação).
 * Esc e clique no fundo fecham; o foco entra no painel, fica preso nele e, ao fechar,
 * volta ao elemento que o abriu.
 */
export function SidePanel({
  open,
  onClose,
  title,
  children,
  actionLabel,
  onAction,
  actionDisabled,
  actionFormId,
}: {
  open: boolean
  onClose: () => void
  title: string
  children?: React.ReactNode
  actionLabel?: string
  onAction?: () => void
  actionDisabled?: boolean
  /** Se informado, o botão de ação envia o formulário com este id (type=submit). */
  actionFormId?: string
}) {
  const t = useTranslations('shell')
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(panelRef, open, onClose)

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50" data-testid="side-panel">
      <div className="absolute inset-0 bg-ink/50" aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-card shadow-xl animate-in slide-in-from-right"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id={titleId} className="text-lg font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('close')}
            onClick={onClose}
            className="rounded-md px-2 py-1"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        <div className="flex justify-end gap-2 border-t px-4 py-3">
          <button type="button" onClick={onClose} className="rounded-md border px-4 py-2 text-sm">
            {t('cancel')}
          </button>
          {actionLabel ? (
            <button
              type={actionFormId ? 'submit' : 'button'}
              form={actionFormId}
              onClick={actionFormId ? undefined : onAction}
              disabled={actionDisabled}
              className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
            >
              {actionLabel}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
