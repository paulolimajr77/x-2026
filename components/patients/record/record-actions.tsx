'use client'
import { EllipsisIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

export type ActionItem = {
  key: string
  label: string
  description: string
  icon: React.ReactNode
  href?: string
  onSelect?: () => void
  testId?: string
}

// Celular do desenho: até 700 px (docs/design/responsividade.md).
const PHONE = '(max-width: 700px)'

function subscribePhone(onChange: () => void) {
  const list = window.matchMedia(PHONE)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

function useIsPhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE).matches,
    () => false,
  )
}

function ActionContent({ item }: { item: ActionItem }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink [&_svg]:size-4"
      >
        {item.icon}
      </span>
      <span className="flex min-w-0 flex-col text-left break-words whitespace-normal">
        <strong className="font-bold">{item.label}</strong>
        <span className="text-xs text-muted-foreground">{item.description}</span>
      </span>
    </>
  )
}

/**
 * Botão "…" com as ações usadas de vez em quando, cada uma com ícone, nome e explicação. No
 * computador abre um menu suspenso; no celular, uma folha que sobe do pé da tela. Sem itens, não
 * desenha nada. Esc e toque fora fecham, e o foco volta ao botão.
 */
export function ActionsMenu({
  items,
  title,
  label,
  sheetTestId,
  buttonRef,
  disabled,
}: {
  items: ActionItem[]
  title: string
  label?: string
  sheetTestId?: string
  buttonRef?: React.Ref<HTMLButtonElement>
  disabled?: boolean
}) {
  const t = useTranslations('shell')
  const phone = useIsPhone()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  // A ação escolhida só roda depois que a lista fechou e o foco voltou ao botão: assim um
  // painel ou janela aberto por ela devolve o foco a este botão, e não a um item que sumiu.
  const pending = useRef<(() => void) | undefined>(undefined)
  // O botão é recriado ao trocar entre menu e folha: sem lista de dependências, a referência de
  // quem chamou acompanha o botão atual.
  useImperativeHandle(buttonRef, () => triggerRef.current as HTMLButtonElement)

  if (items.length === 0) return null

  const runPending = (event: Event) => {
    const run = pending.current
    if (!run) return
    pending.current = undefined
    event.preventDefault()
    triggerRef.current?.focus()
    run()
  }
  const trigger = (
    <Button
      ref={triggerRef}
      type="button"
      variant="outline"
      size="icon"
      aria-label={label ?? t('moreActions')}
      disabled={disabled}
    >
      <EllipsisIcon aria-hidden="true" />
    </Button>
  )

  if (phone)
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          data-testid={sheetTestId}
          aria-describedby={undefined}
          className="max-h-[85dvh] gap-1 overflow-y-auto rounded-t-box p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          onCloseAutoFocus={runPending}
        >
          <SheetTitle className="sr-only">{title}</SheetTitle>
          {items.map((item) => {
            const className =
              'flex min-h-14 w-full flex-none cursor-pointer items-start gap-3 rounded-lg px-3 py-3 text-sm hover:bg-accent focus-visible:bg-accent'
            const pick = () => {
              pending.current = item.onSelect
              setOpen(false)
            }
            return item.href ? (
              <Link
                key={item.key}
                href={item.href}
                className={className}
                data-testid={item.testId}
                onClick={pick}
              >
                <ActionContent item={item} />
              </Link>
            ) : (
              <button
                key={item.key}
                type="button"
                className={className}
                data-testid={item.testId}
                onClick={pick}
              >
                <ActionContent item={item} />
              </button>
            )
          })}
        </SheetContent>
      </Sheet>
    )

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={14}
        className="w-[min(430px,calc(100vw-28px))]"
        onCloseAutoFocus={runPending}
      >
        {items.map((item) => (
          <DropdownMenuItem
            key={item.key}
            asChild={Boolean(item.href)}
            data-testid={item.testId}
            onSelect={() => {
              pending.current = item.onSelect
            }}
            className="items-start"
          >
            {item.href ? (
              <Link href={item.href}>
                <ActionContent item={item} />
              </Link>
            ) : (
              <ActionContent item={item} />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
