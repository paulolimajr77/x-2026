'use client'
// Passo "Profissionais" do serviço (tarefa 1.10d): só quem faz o serviço. Ninguém marcado = todos
// os profissionais fazem. Desde a 1.33 parte 2 não há preço por profissional.
import { useTranslations } from 'next-intl'
import { Checkbox } from '@/components/ui/checkbox'
import type { Currency, MoneyLocale } from '@/lib/money'
import type { ServiceDraft } from '@/lib/services/schema'

type Props = {
  draft: ServiceDraft
  patch: (changes: Partial<ServiceDraft>) => void
  error: string | null
  /** Profissionais de saúde ativos; `left` = saiu da equipe mas ainda está na lista do serviço. */
  professionals: { id: string; name: string; left: boolean }[]
  currency: Currency
  locale: MoneyLocale
}

export function ProfessionalsStep({ draft, patch, error, professionals }: Props) {
  const t = useTranslations('services.fields.professionals')

  const selected = (id: string) => draft.professionals.some((p) => p.userId === id)
  const toggle = (id: string, on: boolean) =>
    patch({
      professionals: on
        ? [...draft.professionals, { userId: id }]
        : draft.professionals.filter((p) => p.userId !== id),
    })

  return (
    <section className="flex flex-col gap-4" data-testid="service-professionals">
      <div>
        <h4 className="font-bold text-ink">{t('title')}</h4>
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      {professionals.every((p) => p.left) ? (
        <p className="text-sm text-muted-foreground">{t('noProfessionals')}</p>
      ) : (
        <p role="status" className="text-sm text-ink">
          {draft.professionals.length === 0
            ? t('everyone')
            : t('some', { count: draft.professionals.length })}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {professionals.map((person) => {
          const marked = selected(person.id)
          // Quem saiu só aparece se ainda estiver marcado (para poder ser tirado).
          if (person.left && !marked) return null
          return (
            <li
              key={person.id}
              className="rounded-box border p-3"
              data-testid={`service-professional-${person.id}`}
            >
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <Checkbox
                  checked={marked}
                  onCheckedChange={(value) => toggle(person.id, value === true)}
                  aria-label={t('does', { name: person.name })}
                />
                <span className="text-sm font-medium text-ink">
                  {person.left ? t('left', { name: person.name }) : person.name}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
