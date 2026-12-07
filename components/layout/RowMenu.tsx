'use client'
import { EllipsisIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/**
 * Menu "…" de uma linha ou de um cartão. Diferente do MoreMenu (cabeçalho de página), a lista é
 * desenhada dentro da própria linha e o conteúdo é livre (itens e confirmação no mesmo menu).
 */
export function RowMenu({
  label,
  testId,
  open,
  onOpenChange,
  onCloseAutoFocus,
  children,
}: {
  label: string
  testId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Ao fechar, o foco volta ao botão "…"; quem leva o foco a outro lugar impede isso aqui. */
  onCloseAutoFocus?: (event: Event) => void
  children: React.ReactNode
}) {
  const [container, setContainer] = useState<HTMLSpanElement | null>(null)
  return (
    <span ref={setContainer} className="inline-flex">
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={label} data-testid={testId}>
            <EllipsisIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          collisionPadding={14}
          container={container}
          onCloseAutoFocus={onCloseAutoFocus}
          className="w-64 max-w-[calc(100vw-28px)] text-left max-desk:**:data-[slot=dropdown-menu-item]:min-h-[44px]"
        >
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
