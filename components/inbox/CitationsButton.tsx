'use client'
import { BookOpen } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { HelpTip } from '@/components/ui/help-tip'
import type { Citation } from '@/lib/agent/turn/contract'

/** O trecho é pedaço de um .md: os sinais saem, o texto e os saltos de linha ficam. */
export const plainText = (markdown: string): string =>
  markdown
    .replace(/^[ \t]*(#{1,6}|>)[ \t]+/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')

/** "Fontes (n)" na bolha da IA: abre os materiais e os trechos em que a resposta se apoiou. */
export function CitationsButton({ citations }: { citations: Citation[] }) {
  const t = useTranslations('inbox')
  const shell = useTranslations('shell')
  if (citations.length === 0) return null
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="self-start">
          <BookOpen aria-hidden="true" className="size-3.5" />
          {t('sources', { n: citations.length })}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={shell('close')}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1">
            {t('sourcesTitle')}
            <HelpTip label={t('sourcesTitle')}>{t('sourcesHelp')}</HelpTip>
          </DialogTitle>
          <DialogDescription>{t('sourcesIntro')}</DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
          {citations.map((c, i) => (
            <li key={`${c.material}-${i}`} className="flex flex-col gap-1 rounded-lg border p-3">
              <span className="text-sm font-bold">{c.material}</span>
              <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
                {plainText(c.text)}
              </p>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
