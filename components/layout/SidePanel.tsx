'use client'
import { XIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Orbit } from './Orbit'
import { useReturnFocus } from './use-return-focus'

/**
 * Painel que desliza da direita, na altura da janela (tela inteira até 700 px), com cabeçalho e
 * rodapé fixos (Cancelar / ação) e miolo rolável. Esc e clique no fundo fecham; o foco entra no
 * painel, fica preso nele e, ao fechar, volta ao elemento que o abriu.
 */
export function SidePanel({
  open,
  onClose,
  title,
  subtitle,
  children,
  actionLabel,
  onAction,
  actionDisabled,
  actionFormId,
  cancelLabel,
  footerActions,
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children?: React.ReactNode
  actionLabel?: string
  onAction?: () => void
  actionDisabled?: boolean
  /** Se informado, o botão de ação envia o formulário com este id (type=submit). */
  actionFormId?: string
  /** Em painel que só mostra, "Fechar" no lugar de "Cancelar". */
  cancelLabel?: string
  /** Botões a mais no rodapé, depois de "Cancelar"/"Fechar" (ex.: "Agendar" no painel da venda). */
  footerActions?: React.ReactNode
}) {
  const t = useTranslations('shell')
  const returnFocus = useReturnFocus(open)

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent
        side="right"
        data-testid="side-panel"
        aria-modal="true"
        onCloseAutoFocus={returnFocus}
        // Sem subtítulo não há descrição para o leitor de tela apontar.
        {...(subtitle ? {} : { 'aria-describedby': undefined })}
      >
        <SheetHeader>
          <div className="min-w-0">
            <SheetTitle>{title}</SheetTitle>
            <Orbit />
            {subtitle ? (
              <SheetDescription className="mt-1 text-xs break-words">{subtitle}</SheetDescription>
            ) : null}
          </div>
          <SheetClose asChild>
            <Button variant="ghost" size="icon" aria-label={t('close')}>
              <XIcon aria-hidden="true" />
            </Button>
          </SheetClose>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[22px] py-5 max-tab:px-3.5">
          {children}
        </div>
        <SheetFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {cancelLabel ?? t('cancel')}
          </Button>
          {footerActions}
          {actionLabel ? (
            <Button
              type={actionFormId ? 'submit' : 'button'}
              form={actionFormId}
              onClick={actionFormId ? undefined : onAction}
              disabled={actionDisabled}
            >
              {actionLabel}
            </Button>
          ) : null}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
