'use client'
import { EllipsisIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export type MoreMenuItem = {
  key: string
  label: string
  description: string
  href?: string
  onSelect?: () => void
  testId?: string
}

/**
 * Botão "…" com as ações usadas de vez em quando, cada uma com nome e explicação. Sem itens,
 * não desenha nada. Esc e clique fora fecham, e o foco volta ao botão.
 */
export function MoreMenu({ items, testId }: { items: MoreMenuItem[]; testId?: string }) {
  const t = useTranslations('shell')
  const triggerRef = useRef<HTMLButtonElement>(null)
  // A ação escolhida só roda depois que o menu fechou e o foco voltou ao botão: assim um
  // painel ou janela aberto por ela devolve o foco a este botão, e não a um item que sumiu.
  const pending = useRef<(() => void) | undefined>(undefined)

  if (items.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="outline"
          size="icon"
          aria-label={t('moreActions')}
          data-testid={testId}
        >
          <EllipsisIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={14}
        className="w-[min(430px,calc(100vw-28px))]"
        onCloseAutoFocus={(event) => {
          const run = pending.current
          if (!run) return
          pending.current = undefined
          event.preventDefault()
          triggerRef.current?.focus()
          run()
        }}
      >
        {items.map((item) => {
          const content = (
            <span className="flex min-w-0 flex-col break-words">
              <strong className="font-bold">{item.label}</strong>
              <span className="text-xs text-muted-foreground">{item.description}</span>
            </span>
          )
          return (
            <DropdownMenuItem
              key={item.key}
              asChild={Boolean(item.href)}
              onSelect={() => {
                pending.current = item.onSelect
              }}
              className="items-start"
              data-testid={item.testId}
            >
              {item.href ? <Link href={item.href}>{content}</Link> : content}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
