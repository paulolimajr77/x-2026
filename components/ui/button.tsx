import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'cn'
import { Slot } from 'radix-ui'

// Medidas do desenho: 40 px de altura no computador; abaixo de 1101 px, alvo de toque de 44 px.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border text-sm font-semibold whitespace-nowrap transition-all outline-none select-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid disabled:pointer-events-none disabled:opacity-55 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'border-brand bg-primary text-primary-foreground hover:bg-primary-hover',
        outline: 'border-border bg-card text-foreground hover:bg-muted aria-expanded:bg-muted',
        secondary: 'border-secondary bg-secondary text-secondary-foreground hover:brightness-95',
        ghost: 'border-transparent hover:bg-muted aria-expanded:bg-muted',
        destructive: 'border-danger-soft bg-danger-soft text-danger hover:brightness-95',
        ai: 'border-ai-soft bg-ai-soft text-ai-ink hover:brightness-95',
        link: 'border-transparent font-bold text-primary-ink underline underline-offset-3',
      },
      size: {
        default: 'h-10 gap-2 px-4 max-desk:h-11',
        xs: "h-7 gap-1 px-2 text-xs max-desk:h-11 [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-9 gap-1.5 px-3 max-desk:h-11',
        lg: 'h-11 gap-2 px-5',
        icon: 'size-10 max-desk:size-11',
        'icon-xs': "size-7 max-desk:size-11 [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-9 max-desk:size-11',
        'icon-lg': 'size-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : 'button'

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
