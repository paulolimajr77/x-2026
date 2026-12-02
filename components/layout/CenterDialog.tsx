'use client'
import { XIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Orbit } from './Orbit'
import { useReturnFocus } from './use-return-focus'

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
  const returnFocus = useReturnFocus(true)

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        data-testid={testId}
        aria-modal="true"
        aria-describedby={undefined}
        onCloseAutoFocus={returnFocus}
        onInteractOutside={(event) => event.preventDefault()}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 tab:max-w-2xl"
      >
        <div className="flex flex-none items-start justify-between gap-3 border-b px-[22px] py-[18px] max-tab:px-3.5">
          <div className="min-w-0 flex-1">
            <DialogTitle>{title}</DialogTitle>
            <Orbit />
            {header}
          </div>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label={t('close')}>
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[22px] py-5 max-tab:px-3.5">
          {children}
        </div>
        {footer ? (
          <div className="flex flex-none flex-wrap items-center justify-end gap-3 border-t px-[22px] py-4 max-tab:px-3.5">
            {footer}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
