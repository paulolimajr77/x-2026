'use client'

import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'cn'
import { Toggle as TogglePrimitive } from 'radix-ui'

const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-1 rounded-lg text-sm font-medium whitespace-nowrap transition-all outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-pressed:bg-muted data-[state=on]:bg-muted dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-transparent',
        outline: 'border border-input bg-transparent hover:bg-muted',
        // Pílula de filtro do desenho: ligada, fica na cor do texto.
        filter:
          'rounded-full border border-border bg-card font-semibold aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-card data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-card',
        // Escolha (atalho, dia, vigência): ligada, fica na cor principal suave.
        // Opção de um controle segmentado (dentro de uma faixa suave): ligada, vira cartão.
        segment:
          'border border-transparent bg-transparent font-semibold hover:bg-card/60 data-[state=on]:border-border data-[state=on]:bg-card data-[state=on]:text-primary-ink',
        choice:
          'border border-border bg-card font-semibold aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary-ink data-[state=on]:border-primary data-[state=on]:bg-primary-soft data-[state=on]:text-primary-ink',
      },
      size: {
        default:
          'h-9 min-w-9 px-3 max-desk:h-11 max-desk:min-w-11 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        sm: "h-7 min-w-7 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-9 min-w-9 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Toggle({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
