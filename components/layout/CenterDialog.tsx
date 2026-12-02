'use client'
import { useTranslations } from 'next-intl'
import { useId, useRef } from 'react'
import { useFocusTrap } from './use-focus-trap'

/**
 * Janela central com fundo escurecido (assistentes e editores maiores que um painel lateral).
 * Esc fecha; o foco entra, fica preso e volta a quem abriu. Cabeçalho e rodapé são fixos e o
 * miolo rola. Clique no fundo NÃO fecha: quem preenche não perde o que digitou por engano.
 */
export function CenterDialog({
  title,
  onClose,
  header,
  footer,
  children,
  testId = 'center-dialog',
}: {
  title: string
  onClose: () => void
  /** Conteúdo abaixo do título (selo, resumo, abas). */
  header?: React.ReactNode
  footer?: React.ReactNode
  children: React.ReactNode
  testId?: string
}) {
  const t = useTranslations('shell')
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, onClose)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" data-testid={testId}>
      <div className="absolute inset-0 bg-ink/50" aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex max-h-full w-full max-w-2xl flex-col rounded-lg bg-card shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-ink">
              {title}
            </h2>
            {header}
          </div>
          <button
            type="button"
            aria-label={t('close')}
            onClick={onClose}
            className="rounded-md px-2 py-1"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t px-5 py-3">{footer}</div>
        ) : null}
      </div>
    </div>
  )
}
