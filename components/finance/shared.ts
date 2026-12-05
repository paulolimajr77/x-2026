'use client'
// O que as peças do financeiro compartilham: opções vindas do servidor e textos.
import { useTranslations } from 'next-intl'
import { useCallback } from 'react'
import { authorshipLine } from '@/lib/finance/authorship'
import type { DefaultCategoryKey, EntryKind } from '@/lib/finance/schema'
import type { FinanceEntry } from '@/lib/finance/view'
import { formatMoney, type Currency, type MoneyLocale } from '@/lib/money'

export type CategoryOption = {
  id: string
  kind: EntryKind
  defaultKey: DefaultCategoryKey | null
  name: string | null
  archived: boolean
}

/** Forma de pagamento da clínica com o nome atual. `accepted` = ligada (só essas se oferecem). */
export type MethodOption = { key: string; label: string; accepted: boolean }

export type Money = { currency: Currency; locale: MoneyLocale }

export function useFinanceText() {
  const t = useTranslations('finance')
  const categoryLabel = useCallback(
    (c: CategoryOption) => c.name ?? (c.defaultKey ? t(`categories.default.${c.defaultKey}`) : ''),
    [t],
  )
  const message = useCallback(
    (code: string) =>
      t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic'),
    [t],
  )
  return { categoryLabel, message }
}

/** As frases de autoria de um lançamento. `paid` só existe depois de recebido ou pago. */
export function useAuthorshipText() {
  const t = useTranslations('finance.authorship')
  return useCallback(
    (entry: FinanceEntry): { created: string | null; paid: string | null } => {
      const a = entry.authorship
      if (!a) return { created: null, paid: null }
      const say = (key: string, values?: Record<string, string>) => t(key as never, values as never)
      const line = (input: Parameters<typeof authorshipLine>[0]) => authorshipLine(input, say)
      return {
        created: t('created', {
          line: line({
            who: a.createdBy,
            origin: a.createdOrigin,
            at: a.createdAt,
            source: a.source,
          }),
        }),
        paid: a.paidAt
          ? t(entry.kind === 'income' ? 'received' : 'paid', {
              line: line({ who: a.paidBy, origin: a.paidOrigin, at: a.paidAt }),
            })
          : null,
      }
    },
    [t],
  )
}

export const money = (cents: number, { currency, locale }: Money) =>
  formatMoney(cents, currency, locale)

/** Dia civil 'AAAA-MM-DD' como dia/mês no idioma da clínica. */
export const shortDay = (day: string, locale: MoneyLocale) =>
  new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

/** Dia civil 'AAAA-MM-DD' completo (dd/mm/aaaa) no idioma da clínica. */
export const fullDay = (day: string, locale: MoneyLocale) =>
  new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`))

/** As formas ligadas, mais a que já está gravada (mesmo desligada). */
export function methodChoices(methods: MethodOption[], current: string | null): MethodOption[] {
  return methods.filter((m) => m.accepted || m.key === current)
}
