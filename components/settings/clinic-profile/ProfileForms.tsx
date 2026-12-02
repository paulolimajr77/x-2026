'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  SPECIALTIES,
  TEAM_SIZES,
  formatTaxId,
  phoneForInput,
  taxIdKindFor,
  type AccountType,
  type ClinicProfile,
} from '@/lib/clinic/profile'
import type { CountryCode } from '@/lib/country'
import { Field } from './Field'

type Props = { profile: ClinicProfile; country: CountryCode }

const CHIP =
  'flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm has-data-checked:border-primary has-data-checked:bg-primary-soft has-data-checked:text-primary-ink max-desk:min-h-11'

/** Identificação: tipo de conta, nome, nome comercial e documento fiscal do país. */
export function IdentificationForm({ profile, country }: Props) {
  const t = useTranslations('clinicProfile')
  const [accountType, setAccountType] = useState<AccountType>(profile.account_type)
  const kind = taxIdKindFor(country, accountType)
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="account_type">{t('accountType.label')}</Label>
        <NativeSelect
          id="account_type"
          name="account_type"
          value={accountType}
          onChange={(e) => setAccountType(e.target.value as AccountType)}
        >
          <NativeSelectOption value="company">{t('accountType.company')}</NativeSelectOption>
          <NativeSelectOption value="individual">{t('accountType.individual')}</NativeSelectOption>
        </NativeSelect>
        {accountType !== profile.account_type && accountType === 'individual' ? (
          <p role="note" className="text-xs text-muted-foreground">
            {t('accountType.changeHint')}
          </p>
        ) : null}
      </div>
      <Field
        name="legal_name"
        label={t(`labels.legalName.${accountType}`)}
        defaultValue={profile.legal_name}
        maxLength={120}
      />
      {accountType === 'company' ? (
        <Field
          name="trade_name"
          label={t('labels.tradeName')}
          defaultValue={profile.trade_name}
          maxLength={120}
        />
      ) : null}
      <Field
        key={kind}
        name="tax_id"
        label={t(`labels.taxId.${kind}`)}
        defaultValue={profile.tax_id ? formatTaxId(kind, profile.tax_id) : ''}
        placeholder={t(`placeholders.${kind}`)}
        inputMode="text"
        maxLength={40}
      />
    </>
  )
}

export function LegalRepForm({ profile, country }: Props) {
  const t = useTranslations('clinicProfile')
  const kind = country === 'PT' ? 'nif' : 'cpf'
  return (
    <>
      <p className="text-sm text-muted-foreground">{t('hints.legalRep')}</p>
      <Field
        name="legal_rep_name"
        label={t('labels.legalRepName')}
        defaultValue={profile.legal_rep_name}
        maxLength={120}
      />
      <Field
        name="legal_rep_role"
        label={t('labels.legalRepRole')}
        defaultValue={profile.legal_rep_role}
        maxLength={120}
      />
      <Field
        name="legal_rep_tax_id"
        label={t(`labels.taxId.${kind}`)}
        defaultValue={profile.legal_rep_tax_id ? formatTaxId(kind, profile.legal_rep_tax_id) : ''}
        placeholder={t(`placeholders.${kind}`)}
        maxLength={40}
      />
      <Field
        name="legal_rep_email"
        label={t('labels.legalRepEmail')}
        defaultValue={profile.legal_rep_email}
        type="email"
        inputMode="email"
        maxLength={254}
      />
      <Field
        name="legal_rep_phone"
        label={t('labels.legalRepPhone')}
        defaultValue={phoneForInput(profile.legal_rep_phone_e164, country)}
        type="tel"
        inputMode="tel"
        placeholder={t('placeholders.phone')}
      />
    </>
  )
}

export function ContactForm({ profile, country }: Props) {
  const t = useTranslations('clinicProfile')
  return (
    <>
      <Field
        name="email"
        label={t('labels.email')}
        hint={t('hints.email')}
        defaultValue={profile.email}
        type="email"
        inputMode="email"
        maxLength={254}
      />
      <Field
        name="phone"
        label={t('labels.phone')}
        defaultValue={phoneForInput(profile.phone_e164, country)}
        type="tel"
        inputMode="tel"
        placeholder={t('placeholders.phone')}
      />
    </>
  )
}

export function SocialForm({ profile }: Props) {
  const t = useTranslations('clinicProfile')
  return (
    <>
      <Field
        name="website"
        label={t('labels.website')}
        defaultValue={profile.website}
        inputMode="url"
        maxLength={200}
      />
      {(['instagram', 'facebook', 'linkedin', 'youtube', 'tiktok'] as const).map((name) => (
        <Field
          key={name}
          name={name}
          label={t(`labels.${name}`)}
          defaultValue={profile[name]}
          placeholder={t('placeholders.social')}
          maxLength={200}
        />
      ))}
      <p className="text-xs text-muted-foreground">{t('hints.social')}</p>
    </>
  )
}

export function AddressForm({ profile }: Props) {
  const t = useTranslations('clinicProfile')
  return (
    <>
      <Field
        name="postal_code"
        label={t('labels.postalCode')}
        defaultValue={profile.postal_code}
        placeholder={t('placeholders.postalCode')}
        inputMode="text"
        maxLength={12}
      />
      <Field name="state" label={t('labels.state')} defaultValue={profile.state} maxLength={60} />
      <Field name="city" label={t('labels.city')} defaultValue={profile.city} maxLength={80} />
      <Field
        name="district"
        label={t('labels.district')}
        defaultValue={profile.district}
        maxLength={80}
      />
      <Field
        name="street"
        label={t('labels.street')}
        defaultValue={profile.street}
        maxLength={120}
      />
      <Field
        name="street_number"
        label={t('labels.streetNumber')}
        defaultValue={profile.street_number}
        maxLength={20}
      />
      <Field
        name="complement"
        label={t('labels.complement')}
        defaultValue={profile.complement}
        maxLength={80}
      />
    </>
  )
}

export function SegmentsForm({ profile }: Props) {
  const t = useTranslations('clinicProfile')
  return (
    <>
      <fieldset>
        <legend className="text-sm font-medium text-ink">{t('labels.specialties')}</legend>
        <p className="mt-1 text-xs text-muted-foreground">{t('hints.specialties')}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {SPECIALTIES.map((value) => (
            <label key={value} className={CHIP}>
              <Checkbox
                name="specialties"
                value={value}
                defaultChecked={profile.specialties.includes(value)}
              />
              {t(`specialties.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium text-ink">{t('labels.teamSize')}</legend>
        <RadioGroup
          name="team_size"
          defaultValue={profile.team_size ?? undefined}
          className="mt-2 flex flex-wrap gap-2"
        >
          {TEAM_SIZES.map((value) => (
            <label key={value} className={CHIP}>
              <RadioGroupItem value={value} />
              {t(`teamSize.${value}`)}
            </label>
          ))}
        </RadioGroup>
      </fieldset>
    </>
  )
}
