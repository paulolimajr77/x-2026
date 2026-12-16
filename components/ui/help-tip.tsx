'use client'
import { CircleQuestionMark } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** O "?" de um campo ou aviso. Abre ao passar o mouse, ao focar e ao toque. */
export function HelpTip({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTranslations('shell')
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        type="button"
        aria-label={t('help', { field: label })}
        className="inline-flex size-6 flex-none items-center justify-center rounded-full text-muted-foreground max-desk:size-11"
        onClick={(event) => {
          // Sem isto o Radix fecha no clique, e no toque a dica nunca apareceria.
          event.preventDefault()
          setOpen(true)
        }}
      >
        <CircleQuestionMark aria-hidden="true" className="size-4" />
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(20rem,calc(100vw-2rem))]">{children}</TooltipContent>
    </Tooltip>
  )
}
