'use client'
import { Check, ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { initials } from '@/lib/display-name'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { switchClinic } from '@/lib/tenancy/actions'
import { cn } from '@/lib/utils'

export type ShellOrg = ActiveOrg & { city?: string | null }

/** Avatar do desenho: círculo com um canto reto. */
export function ShellAvatar({ name }: { name: string }) {
  return (
    <Avatar aria-hidden="true" className="size-9 after:hidden">
      <AvatarFallback className="rounded-[999px_999px_999px_4px] bg-primary-soft text-[0.82em] font-extrabold text-primary-ink">
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}

const CARD =
  'flex min-h-[52px] w-full min-w-0 items-center gap-2.5 rounded-lg border bg-card px-2.5 py-1.5 text-left rail:justify-center rail:px-0'

/**
 * Clínica ativa: iniciais, nome, cidade e moeda. Com 2 ou mais clínicas vira botão que abre a
 * lista; cada clínica é um envio de switchClinic (o servidor confere o vínculo).
 */
export function ClinicCard({ org, orgs }: { org: ShellOrg; orgs: ActiveOrg[] }) {
  const t = useTranslations('header')
  const canSwitch = orgs.length > 1
  // Trocou a clínica ativa (por este menu, pela gaveta ou por outra aba): a lista volta a ficar
  // fechada. Ajuste durante o desenho, sem esperar um efeito.
  const [list, setList] = useState({ orgId: org.id, open: false })
  if (list.orgId !== org.id) setList({ orgId: org.id, open: false })
  const open = list.orgId === org.id && list.open
  const setOpen = (next: boolean) => setList({ orgId: org.id, open: next })

  const content = (
    <>
      <ShellAvatar name={org.name} />
      <span className="flex min-w-0 flex-1 flex-col rail:sr-only">
        <span className="truncate font-bold" data-testid="active-clinic-name">
          {org.name}
        </span>
        <span className="truncate text-[0.86em] text-muted-foreground">
          {[org.city, org.currency].filter(Boolean).join(' · ')}
        </span>
      </span>
    </>
  )

  if (!canSwitch) {
    return (
      <div className={CARD} title={org.name}>
        {content}
      </div>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        data-testid="clinic-switcher"
        title={org.name}
        className={cn(CARD, 'cursor-pointer hover:bg-muted')}
      >
        {content}
        <span className="sr-only">{t('switchClinic')}</span>
        <ChevronRight aria-hidden="true" className="size-4 flex-none rail:hidden" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t('switchClinic')}
        className="w-64 max-w-[calc(100vw-2rem)] gap-1"
      >
        <PopoverTitle className="px-2 py-1 text-xs text-muted-foreground">
          {t('switchClinic')}
        </PopoverTitle>
        <ul className="flex max-h-[60vh] flex-col gap-px overflow-y-auto">
          {orgs.map((o) => {
            const active = o.id === org.id
            const row = cn(
              'flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left hover:bg-muted max-desk:min-h-11',
              active && 'font-bold text-primary-ink',
            )
            const label = <span className="min-w-0 flex-1 truncate">{o.name}</span>
            return (
              <li key={o.id}>
                {active ? (
                  // Já é a clínica ativa: só fecha a lista, sem pedir troca ao servidor.
                  <button
                    type="button"
                    aria-current="true"
                    className={row}
                    onClick={() => setOpen(false)}
                  >
                    {label}
                    <Check aria-hidden="true" className="size-4 flex-none" />
                  </button>
                ) : (
                  <form action={switchClinic}>
                    <input type="hidden" name="orgId" value={o.id} />
                    <button type="submit" className={row}>
                      {label}
                    </button>
                  </form>
                )}
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
