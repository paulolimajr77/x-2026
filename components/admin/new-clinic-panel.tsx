'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { createClinic, type AdminFormState } from '@/lib/admin/actions'
import { getCountryConfig, type CountryCode } from '@/lib/country'

const INITIAL: AdminFormState = { error: null }
const FORM_ID = 'new-clinic-form'
const SYMBOL = { EUR: '€', BRL: 'R$' } as const

export function NewClinicPanel() {
  const t = useTranslations('admin')
  const [open, setOpen] = useState(false)
  const [country, setCountry] = useState<CountryCode>('PT')
  const cfg = getCountryConfig(country)
  const [state, action, pending] = useActionState(createClinic, INITIAL)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground"
      >
        {t('list.newClinic')}
      </button>
      <SidePanel
        open={open}
        onClose={() => setOpen(false)}
        title={t('form.title')}
        actionLabel={t('form.create')}
        actionFormId={FORM_ID}
        actionDisabled={pending}
      >
        <form id={FORM_ID} action={action} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {t('form.name')}
            <input
              name="name"
              required
              maxLength={120}
              className="rounded-md border bg-background px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('form.slug')}
            <input
              name="slug"
              required
              minLength={3}
              maxLength={60}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              className="rounded-md border bg-background px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('form.country')}
            <select
              name="country"
              value={country}
              onChange={(e) => setCountry(e.target.value as CountryCode)}
              className="rounded-md border bg-background px-3 py-2"
            >
              <option value="BR">{t('countries.BR')}</option>
              <option value="PT">{t('countries.PT')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('form.currency')}
            <input
              name="currency"
              value={cfg.currency}
              readOnly
              aria-label={SYMBOL[cfg.currency]}
              className="rounded-md border bg-muted px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('form.locale')}
            <select
              key={`l-${country}`}
              name="locale"
              defaultValue={cfg.defaultLocale}
              className="rounded-md border bg-background px-3 py-2"
            >
              <option value="pt-BR">pt-BR</option>
              <option value="pt-PT">pt-PT</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('form.timezone')}
            <input
              key={`t-${country}`}
              name="timezone"
              defaultValue={cfg.defaultTimezone}
              className="rounded-md border bg-background px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('form.adminEmail')}
            <input
              type="email"
              name="adminEmail"
              required
              className="rounded-md border bg-background px-3 py-2"
            />
          </label>
          {state.error ? (
            <p role="alert" className="text-sm text-destructive" data-testid="admin-form-error">
              {t(`errors.${state.error as 'generic'}`)}
            </p>
          ) : null}
        </form>
      </SidePanel>
    </>
  )
}
