'use client'
// Passo "Profissionais" do serviço (tarefa 1.10d): quem faz o serviço e o preço de cada um, no
// avulso e em cada pack pronto. Ninguém marcado = todos os profissionais fazem. Vazio = o preço do
// serviço (ou do pack). As mesmas regras valem no banco.
import { useTranslations } from 'next-intl'
import { Checkbox } from '@/components/ui/checkbox'
import { formatMoney, parseMoneyInput, type Currency, type MoneyLocale } from '@/lib/money'
import type { DraftProfessional, ServiceDraft } from '@/lib/services/schema'
import { TextInput } from './Inputs'

type Props = {
  draft: ServiceDraft
  patch: (changes: Partial<ServiceDraft>) => void
  error: string | null
  /** Profissionais de saúde ativos; `left` = saiu da equipe mas ainda está na lista do serviço. */
  professionals: { id: string; name: string; left: boolean }[]
  currency: Currency
  locale: MoneyLocale
}

const symbolOf = (currency: Currency) => (currency === 'EUR' ? '€' : 'R$')

export function ProfessionalsStep({ draft, patch, error, professionals, currency, locale }: Props) {
  const t = useTranslations('services.fields.professionals')
  const symbol = symbolOf(currency)
  const money = (cents: number) => formatMoney(cents, currency, locale)
  const singleCents = parseMoneyInput(draft.singlePrice, locale)
  const priced = draft.sellsSingle || draft.sellsPackage
  // Packs que valem (sessões e valor válidos), na ordem do editor.
  const packs = draft.sellsPackage
    ? draft.packs
        .filter((p) => p.active && /^\d{1,3}$/.test(p.sessions.trim()))
        .map((p) => ({
          sessions: Number(p.sessions),
          totalCents: parseMoneyInput(p.total, locale),
        }))
    : []

  const selected = (id: string) => draft.professionals.find((p) => p.userId === id) ?? null
  const setOne = (id: string, changes: Partial<DraftProfessional>) =>
    patch({
      professionals: draft.professionals.map((p) => (p.userId === id ? { ...p, ...changes } : p)),
    })
  const toggle = (id: string, on: boolean) =>
    patch({
      professionals: on
        ? [...draft.professionals, { userId: id, singlePrice: '', packs: {} }]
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
          const row = selected(person.id)
          // Quem saiu só aparece se ainda estiver marcado (para poder ser tirado).
          if (person.left && !row) return null
          const ownSingle = row ? parseMoneyInput(row.singlePrice, locale) : null
          return (
            <li
              key={person.id}
              className="rounded-box border p-3"
              data-testid={`service-professional-${person.id}`}
            >
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <Checkbox
                  checked={row !== null}
                  onCheckedChange={(value) => toggle(person.id, value === true)}
                  aria-label={t('does', { name: person.name })}
                />
                <span className="text-sm font-medium text-ink">
                  {person.left ? t('left', { name: person.name }) : person.name}
                </span>
              </label>
              {row && priced ? (
                <div className="mt-2 grid gap-3 tab:grid-cols-2">
                  <TextInput
                    label={t('single')}
                    value={row.singlePrice}
                    onChange={(value) => setOne(person.id, { singlePrice: value })}
                    prefix={symbol}
                    inputMode="decimal"
                    name={`professional-single-${person.id}`}
                    hint={
                      singleCents !== null && singleCents > 0
                        ? t('emptyIs', { price: money(singleCents) })
                        : undefined
                    }
                  />
                  {packs.map((pack) => (
                    <TextInput
                      key={pack.sessions}
                      label={t('pack', { sessions: pack.sessions })}
                      value={row.packs[String(pack.sessions)] ?? ''}
                      onChange={(value) =>
                        setOne(person.id, {
                          packs: { ...row.packs, [String(pack.sessions)]: value },
                        })
                      }
                      prefix={symbol}
                      inputMode="decimal"
                      name={`professional-pack-${person.id}-${pack.sessions}`}
                      hint={
                        pack.totalCents !== null && pack.totalCents > 0
                          ? t('emptyIs', { price: money(pack.totalCents) })
                          : undefined
                      }
                    />
                  ))}
                  {ownSingle !== null && ownSingle > 0 && packs.length > 0 ? (
                    <p className="text-xs text-muted-foreground tab:col-span-2">{t('packCap')}</p>
                  ) : null}
                </div>
              ) : null}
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
