'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { createClinic, type AdminFormState } from '@/lib/admin/actions'
import { getCountryConfig, type CountryCode } from '@/lib/country'
import { CURRENCY_SYMBOL } from './clinic-format'

const INITIAL: AdminFormState = { error: null }
const FORM_ID = 'new-clinic-form'

function Row({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  )
}

export function NewClinicPanel() {
  const t = useTranslations('admin')
  const [open, setOpen] = useState(false)
  const [country, setCountry] = useState<CountryCode>('PT')
  const cfg = getCountryConfig(country)
  const [state, action, pending] = useActionState(createClinic, INITIAL)

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t('list.newClinic')}
      </Button>
      <SidePanel
        open={open}
        onClose={() => setOpen(false)}
        title={t('form.title')}
        actionLabel={t('form.create')}
        actionFormId={FORM_ID}
        actionDisabled={pending}
      >
        <form
          id={FORM_ID}
          action={action}
          onSubmit={keepValues(action)}
          className="flex flex-col gap-4"
        >
          <Row label={t('form.name')}>
            {(id) => <Input id={id} name="name" required maxLength={120} />}
          </Row>
          <Row label={t('form.slug')}>
            {(id) => (
              <Input
                id={id}
                name="slug"
                required
                minLength={3}
                maxLength={60}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
              />
            )}
          </Row>
          <Row label={t('form.country')}>
            {(id) => (
              <NativeSelect
                id={id}
                name="country"
                value={country}
                onChange={(e) => setCountry(e.target.value as CountryCode)}
              >
                <NativeSelectOption value="BR">{t('countries.BR')}</NativeSelectOption>
                <NativeSelectOption value="PT">{t('countries.PT')}</NativeSelectOption>
              </NativeSelect>
            )}
          </Row>
          <Row label={t('form.currency')}>
            {(id) => (
              <Input
                id={id}
                name="currency"
                value={cfg.currency}
                readOnly
                aria-label={CURRENCY_SYMBOL[cfg.currency]}
                className="bg-muted"
              />
            )}
          </Row>
          <Row label={t('form.locale')}>
            {(id) => (
              <NativeSelect
                id={id}
                key={`l-${country}`}
                name="locale"
                defaultValue={cfg.defaultLocale}
              >
                <NativeSelectOption value="pt-BR">pt-BR</NativeSelectOption>
                <NativeSelectOption value="pt-PT">pt-PT</NativeSelectOption>
              </NativeSelect>
            )}
          </Row>
          <Row label={t('form.timezone')}>
            {(id) => (
              <Input
                id={id}
                key={`t-${country}`}
                name="timezone"
                defaultValue={cfg.defaultTimezone}
              />
            )}
          </Row>
          <Row label={t('form.adminEmail')}>
            {(id) => <Input id={id} type="email" name="adminEmail" required />}
          </Row>
          {state.error ? (
            <Alert variant="danger" data-testid="admin-form-error">
              {t(`errors.${state.error as 'generic'}`)}
            </Alert>
          ) : null}
        </form>
      </SidePanel>
    </>
  )
}
