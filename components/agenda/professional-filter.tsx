'use client'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { readPanel, subscribe, writePanel } from '@/lib/account/panel-preference'
import type { Professional } from '@/lib/agenda/view'
import { ColorDrop } from './appointment-card'

/** No modo automático a lista começa recolhida a partir deste número de profissionais. */
const AUTO_COLLAPSE_FROM = 7

export function ProfessionalFilter({
  professionals,
  hidden,
  onChange,
}: {
  professionals: Professional[]
  /** Os desmarcados. */
  hidden: ReadonlySet<string>
  onChange: (hidden: ReadonlySet<string>) => void
}) {
  const t = useTranslations('agenda.professionals')
  const mode = useSyncExternalStore(subscribe, readPanel, () => 'auto' as const)
  const open = mode === 'auto' ? professionals.length < AUTO_COLLAPSE_FROM : mode === 'open'

  const toggle = (id: string, checked: boolean) => {
    const next = new Set(hidden)
    if (checked) next.delete(id)
    else next.add(id)
    onChange(next)
  }

  return (
    <Card className="px-5" data-testid="professional-filter">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[1.1em] font-semibold">{t('title')}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="aria-expanded:bg-transparent aria-expanded:hover:bg-muted"
          aria-expanded={open}
          aria-label={open ? t('collapse') : t('expand')}
          onClick={() => writePanel(open ? 'collapsed' : 'open')}
        >
          {open ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
        </Button>
      </div>
      {!open ? null : professionals.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {professionals.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-7 min-w-0 cursor-pointer items-center gap-2.5">
                <Checkbox
                  checked={!hidden.has(p.id)}
                  onCheckedChange={(checked) => toggle(p.id, checked === true)}
                />
                <ColorDrop color={p.color} className="size-3" />
                <span className="min-w-0 truncate" title={p.name}>
                  {p.name}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
