'use client'
// O que se vende: pacote ou plano, o pack pronto (1.33) ou o prazo do plano com o início e o período.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { money, type Money } from '@/components/finance/shared'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { SalePayload, SaleKind } from '@/lib/sales/payload'
import type { SaleOptions } from '@/lib/sales/read'
import { shortDate } from './schedule-section'
import { Choice } from './shared'

type Service = SaleOptions['services'][number]

export function OfferSection({
  formId,
  service,
  linked,
  kind,
  onKind,
  noPack,
  canEditServices,
  packId,
  onPack,
  planMonths,
  onPlanMonths,
  startDate,
  onStartDate,
  today,
  standardSale,
  format,
}: {
  formId: string
  service: Service
  linked: boolean
  kind: SaleKind
  onKind: (kind: SaleKind) => void
  noPack: boolean
  canEditServices: boolean
  packId: string | null
  onPack: (pack: Service['packs'][number]) => void
  planMonths: number
  onPlanMonths: (months: number) => void
  startDate: string
  onStartDate: (day: string) => void
  today: string
  /** A venda sem a edição do desconto (dá o período do plano). */
  standardSale: SalePayload['sale'] | null
  format: Money
}) {
  const t = useTranslations('sales.panel')
  const router = useRouter()
  const plan = service.terms
  const packs = service.packs
  const perWeek = service.planSessionsPerWeek ?? 0
  const date = (day: string) => shortDate(day, format.locale)
  return (
    <>
      {!linked && service.sellsPackage && service.sellsPlan ? (
        <Choice<SaleKind>
          label={t('kind')}
          value={kind}
          onChange={onKind}
          options={[
            { value: 'package', label: t('kinds.package') },
            { value: 'plan', label: t('kinds.plan') },
          ]}
        />
      ) : null}

      {noPack ? (
        <Alert variant="warn" data-testid="no-pack-notice">
          <p>{t('noPack')}</p>
          {canEditServices ? (
            <Button
              type="button"
              variant="outline"
              className="mt-2 min-h-11"
              onClick={() => router.push(`/configuracoes/servicos?editar=${service.id}`)}
            >
              {t('registerPack')}
            </Button>
          ) : (
            <p className="mt-1 text-xs">{t('askSomeone')}</p>
          )}
        </Alert>
      ) : null}

      {kind === 'package' && !noPack ? (
        <div className="flex flex-col gap-2">
          {packs.length > 0 ? (
            <Field>
              <FieldLabel id={`${formId}-packs`}>{t('packs.label')}</FieldLabel>
              <div
                role="radiogroup"
                aria-labelledby={`${formId}-packs`}
                className="flex flex-wrap gap-2"
              >
                {packs.map((pack) => {
                  const checked = pack.id === packId
                  return (
                    <Button
                      key={pack.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      variant={checked ? 'default' : 'outline'}
                      className="min-h-11"
                      onClick={() => onPack(pack)}
                    >
                      {t('packs.option', {
                        sessions: pack.sessions,
                        total: money(pack.totalCents, format),
                      })}
                    </Button>
                  )
                })}
              </div>
            </Field>
          ) : null}
        </div>
      ) : kind === 'package' ? null : (
        <div className="flex flex-col gap-3">
          <Field>
            <FieldLabel id={`${formId}-term`}>{t('term')}</FieldLabel>
            <div
              role="radiogroup"
              aria-labelledby={`${formId}-term`}
              className="flex flex-wrap gap-2"
            >
              {plan.map((term) => (
                <Button
                  key={term.months}
                  type="button"
                  role="radio"
                  aria-checked={term.months === planMonths}
                  variant={term.months === planMonths ? 'default' : 'outline'}
                  className="h-auto min-h-11 flex-col gap-0 py-1.5"
                  onClick={() => onPlanMonths(term.months)}
                >
                  <span>{t('termOption', { months: term.months })}</span>
                  <span className="text-xs font-normal">
                    {t('termPerMonth', {
                      amount: money(term.monthlyPriceCents, format),
                    })}
                  </span>
                </Button>
              ))}
            </div>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${formId}-start`}>{t('startDate')}</FieldLabel>
            <Input
              id={`${formId}-start`}
              type="date"
              min={today}
              value={startDate}
              onChange={(e) => onStartDate(e.target.value || today)}
            />
          </Field>
          {standardSale?.periodStart && standardSale.periodEnd ? (
            <p className="text-sm font-semibold text-ink" data-testid="period-line">
              {t('periodLine', {
                start: date(standardSale.periodStart),
                end: date(standardSale.periodEnd),
                sessions: standardSale.quantity,
                perWeek,
              })}
            </p>
          ) : null}
        </div>
      )}
    </>
  )
}
