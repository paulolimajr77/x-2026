'use client'

import * as React from 'react'
import { cn } from 'cn'
import { Accordion as AccordionPrimitive } from 'radix-ui'
import { ChevronRightIcon } from 'lucide-react'

// Medidas do desenho: cada área é um cartão com cabeçalho de 48 px e a seta à direita.

function Accordion({ className, ...props }: React.ComponentProps<typeof AccordionPrimitive.Root>) {
  return (
    <AccordionPrimitive.Root
      data-slot="accordion"
      className={cn('flex w-full flex-col gap-3', className)}
      {...props}
    />
  )
}

function AccordionItem({
  className,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Item>) {
  return (
    <AccordionPrimitive.Item
      data-slot="accordion-item"
      className={cn('min-w-0 overflow-hidden rounded-lg border bg-card', className)}
      {...props}
    />
  )
}

function AccordionTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Trigger>) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        data-slot="accordion-trigger"
        className={cn(
          'group/accordion-trigger flex min-h-12 flex-1 cursor-pointer items-center justify-between gap-3 px-3.5 text-left text-sm font-bold outline-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid disabled:pointer-events-none disabled:opacity-50',
          className,
        )}
        {...props}
      >
        {children}
        <ChevronRightIcon
          aria-hidden="true"
          className="pointer-events-none size-4 shrink-0 transition-transform group-aria-expanded/accordion-trigger:rotate-90"
        />
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  )
}

function AccordionContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Content>) {
  return (
    <AccordionPrimitive.Content
      data-slot="accordion-content"
      className="overflow-hidden text-sm data-open:animate-accordion-down data-closed:animate-accordion-up"
      {...props}
    >
      {/* Sem altura fixa: a lista cresce quando uma permissão ligada mostra o alcance. */}
      <div className={cn('flex flex-col px-3.5 pt-1 pb-3', className)}>{children}</div>
    </AccordionPrimitive.Content>
  )
}

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent }
