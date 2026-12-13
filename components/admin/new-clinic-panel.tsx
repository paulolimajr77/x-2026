'use client'
import { Plus, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { MaxUsersField } from '@/components/admin/MaxUsersField'
import { NewClinicAiKey } from '@/components/admin/new-clinic-ai'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { createClinic, type AdminFormState } from '@/lib/admin/actions'
import { moduleField, TIMEZONES } from '@/lib/admin/clinic-form'
import { AI_MODULES, type AiModule } from '@/lib/ai/currency'
import { getCountryConfig, type CountryCode } from '@/lib/country'

const INITIAL: AdminFormState = { error: null }
const FORM_ID = 'new-clinic-form'

/** Campo com rótulo e, embaixo, a ajuda ou o erro (ligados ao campo para o leitor de tela). */
function Row({
  label,
  help,
  error,
  children,
}: {
  label: string
  help?: string
  error?: string
  children: (aria: {
    id: string
    'aria-describedby'?: string
    'aria-invalid'?: true
  }) => React.ReactNode
}) {
  const id = useId()
  const noteId = `${id}-note`
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children({
        id,
        'aria-describedby': help || error ? noteId : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {error ? <FieldError id={noteId}>{error}</FieldError> : null}
      {!error && help ? <FieldDescription id={noteId}>{help}</FieldDescription> : null}
    </Field>
  )
}

const PAIR = 'grid grid-cols-1 gap-4 tab:grid-cols-2 tab:gap-3'

export function NewClinicPanel() {
  const t = useTranslations('admin')
  const [open, setOpen] = useState(false)
  const [country, setCountry] = useState<CountryCode>('PT')
  const cfg = getCountryConfig(country)
  const [state, action, pending] = useActionState(createClinic, INITIAL)
  const emailTaken = state.error === 'userExists'
  const badAllowance = state.error === 'invalidAllowance'
  const [aiModules, setAiModules] = useState<AiModule[]>([])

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
          {emailTaken ? (
            <Alert variant="warn" data-testid="admin-form-error">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>{t('form.emailHasAccount')}</AlertTitle>
            </Alert>
          ) : null}
          <Row label={t('form.name')} help={t('form.nameHelp')}>
            {(aria) => <Input {...aria} name="name" required maxLength={120} />}
          </Row>
          <div className={PAIR}>
            <Row label={t('form.country')} help={t('form.countryHelp')}>
              {(aria) => (
                <NativeSelect
                  {...aria}
                  name="country"
                  value={country}
                  onChange={(e) => setCountry(e.target.value as CountryCode)}
                >
                  <NativeSelectOption value="BR">{t('countries.BR')}</NativeSelectOption>
                  <NativeSelectOption value="PT">{t('countries.PT')}</NativeSelectOption>
                </NativeSelect>
              )}
            </Row>
            <Row label={t('form.timezone')} help={t('form.timezoneHelp')}>
              {(aria) => (
                // A chave por país troca a lista e volta ao fuso padrão dele.
                <NativeSelect
                  key={country}
                  {...aria}
                  name="timezone"
                  defaultValue={cfg.defaultTimezone}
                >
                  {TIMEZONES[country].map((zone) => (
                    <NativeSelectOption key={zone.id} value={zone.id}>
                      {t(zone.labelKey)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Row>
          </div>
          <div className={PAIR}>
            <Row label={t('form.currency')}>
              {/* Só mostra: o servidor tira a moeda do país. */}
              {(aria) => <Input {...aria} value={t(`currencies.${cfg.currency}`)} readOnly />}
            </Row>
            <Row label={t('form.locale')}>
              {(aria) => (
                <NativeSelect
                  key={country}
                  {...aria}
                  name="locale"
                  defaultValue={cfg.defaultLocale}
                >
                  <NativeSelectOption value="pt-BR">{t('locales.ptBR')}</NativeSelectOption>
                  <NativeSelectOption value="pt-PT">{t('locales.ptPT')}</NativeSelectOption>
                </NativeSelect>
              )}
            </Row>
          </div>
          <Row label={t('form.adminEmail')} error={emailTaken ? t('form.emailTaken') : undefined}>
            {(aria) => <Input {...aria} type="email" name="adminEmail" required />}
          </Row>
          <Row label={t('detail.maxChannels')} help={t('form.maxChannelsHelp')}>
            {(aria) => (
              <MaxUsersField
                {...aria}
                initial={1}
                name="maxChannels"
                max={50}
                label={t('detail.maxChannels')}
              />
            )}
          </Row>
          <FieldSet className="gap-3 border-t pt-4">
            <FieldLegend className="float-left w-full">{t('form.aiSection')}</FieldLegend>
            <div className="flex flex-col">
              {AI_MODULES.map((key) => (
                <label key={key} className="flex min-h-11 items-center justify-between gap-3">
                  <span className="min-w-0 break-words">{t(`modulesNames.${key}`)}</span>
                  <Switch
                    role="checkbox"
                    name={moduleField(key)}
                    checked={aiModules.includes(key)}
                    onCheckedChange={(on) =>
                      setAiModules((list) => (on ? [...list, key] : list.filter((k) => k !== key)))
                    }
                  />
                </label>
              ))}
            </div>
            {aiModules.length > 0 ? (
              <>
                <NewClinicAiKey />
                <Row
                  label={t('detail.aiAllowance')}
                  help={t('detail.aiAllowanceHelp')}
                  error={badAllowance ? t('errors.invalidAllowance') : undefined}
                >
                  {(aria) => <Input {...aria} name="aiAllowance" inputMode="decimal" />}
                </Row>
              </>
            ) : null}
          </FieldSet>
          {state.error && !emailTaken && !badAllowance ? (
            <Alert variant="danger" data-testid="admin-form-error">
              {t(`errors.${state.error as 'generic'}`)}
            </Alert>
          ) : null}
        </form>
      </SidePanel>
    </>
  )
}
