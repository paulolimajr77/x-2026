'use client'
import { useTranslations } from 'next-intl'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useReturnFocus } from './use-return-focus'

/**
 * Janela de confirmação de inativação ou exclusão (regra do dono, 05/12/2026): nada grava no
 * primeiro clique. Diz o que será afetado, com "Cancelar" e o botão da ação. Esc e "Cancelar"
 * fecham sem gravar; clique no fundo não fecha; o foco volta a quem abriu.
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
  pending = false,
  confirmDisabled = false,
  error = null,
  testId = 'confirm-dialog',
  returnFocusLabel,
  children,
}: {
  title: string
  /** Só texto: vai dentro de um <p>. Campos vão em `children`. */
  description: React.ReactNode
  /** Texto do botão da ação, por exemplo "Arquivar". */
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
  pending?: boolean
  /** Trava só o botão da ação (por exemplo, motivo ainda não escolhido); "Cancelar" segue livre. */
  confirmDisabled?: boolean
  error?: string | null
  testId?: string
  /**
   * Rótulo (aria-label) do botão que deve receber o foco ao fechar. Para quem abre pela lista de
   * um menu "…": o item do menu some e o foco se perderia no corpo da página.
   */
  returnFocusLabel?: string
  /** Campos da janela (fora da descrição: campo dentro de <p> é HTML inválido). */
  children?: React.ReactNode
}) {
  const t = useTranslations('shell')
  const returnFocus = useReturnFocus(true)
  return (
    <Dialog open onOpenChange={(next) => (next || pending ? undefined : onClose())}>
      <DialogContent
        data-testid={testId}
        data-confirm=""
        onCloseAutoFocus={(event) => {
          const target = returnFocusLabel
            ? [...document.querySelectorAll<HTMLElement>('[aria-label]')].find(
                (el) => el.getAttribute('aria-label') === returnFocusLabel,
              )
            : null
          if (target) {
            event.preventDefault()
            target.focus()
          } else returnFocus(event)
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error ? <Alert variant="danger">{error}</Alert> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={onConfirm}
            disabled={pending || confirmDisabled}
            data-testid={`${testId}-yes`}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
