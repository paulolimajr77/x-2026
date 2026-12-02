import { getTranslations } from 'next-intl/server'
import {
  saveAddress,
  saveContact,
  saveIdentification,
  saveLegalRep,
  saveSegments,
  saveSocial,
} from '@/lib/clinic/actions'
import {
  formatTaxId,
  missingProfileFields,
  phoneForInput,
  taxIdKindFor,
  type ClinicProfile,
  type MissingField,
} from '@/lib/clinic/profile'
import type { CountryCode } from '@/lib/country'
import {
  AddressForm,
  ContactForm,
  IdentificationForm,
  LegalRepForm,
  SegmentsForm,
  SocialForm,
} from './ProfileForms'
import { ProfileCard } from './ProfileCard'

// Em qual cartão se completa cada dado que falta.
const CARD_OF: Record<MissingField, string> = {
  legal_name: 'identification',
  tax_id: 'identification',
  email: 'contact',
  phone: 'contact',
  address: 'address',
}

function Rows({ rows, empty }: { rows: [string, string | null | undefined][]; empty: string }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words text-ink">{value?.trim() ? value : empty}</dd>
        </div>
      ))}
    </dl>
  )
}

export async function ClinicProfileView({
  profile,
  country,
  clinicName,
  canEdit,
}: {
  profile: ClinicProfile
  country: CountryCode
  clinicName: string
  canEdit: boolean
}) {
  const t = await getTranslations('clinicProfile')
  const empty = t('notProvided')
  const missing = missingProfileFields(profile, country)
  const kind = taxIdKindFor(country, profile.account_type)
  const props = { profile, country }
  const address = [profile.street, profile.street_number, profile.complement]
    .filter((v) => v?.trim())
    .join(', ')
  const place = [profile.district, profile.city, profile.state].filter((v) => v?.trim()).join(' - ')
  const social = (['instagram', 'facebook', 'linkedin', 'youtube', 'tiktok'] as const).map(
    (name): [string, string | null] => [t(`labels.${name}`), profile[name]],
  )

  return (
    <div className="flex flex-col gap-6">
      <section
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
        aria-label={t('title')}
      >
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-ink" data-testid="profile-name">
            {profile.trade_name?.trim() || profile.legal_name?.trim() || clinicName}
          </p>
          <p className="text-sm text-muted-foreground">
            {t(`accountType.${profile.account_type}`)}
            {profile.email ? ` · ${profile.email}` : ''}
          </p>
        </div>
        {missing.length > 0 ? (
          <p
            className="flex flex-wrap items-center gap-2 rounded-full bg-secondary px-3 py-1 text-sm text-ink"
            data-testid="profile-missing"
          >
            <span className="font-medium">{t('missing', { count: missing.length })}</span>
            <span className="text-muted-foreground">
              {missing.map((m) => t(`fields.${m}`)).join(', ')}
            </span>
            {canEdit ? (
              <a href={`#card-${CARD_OF[missing[0]]}`} className="text-brand underline">
                {t('completeLink')}
              </a>
            ) : null}
          </p>
        ) : (
          <p
            className="rounded-full bg-ok-soft px-3 py-1 text-sm font-medium text-ok"
            data-testid="profile-complete"
          >
            {t('complete')}
          </p>
        )}
      </section>

      {!canEdit ? <p className="text-sm text-muted-foreground">{t('readOnly')}</p> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <ProfileCard
          id="identification"
          title={t('cards.identification')}
          action={saveIdentification}
          canEdit={canEdit}
          summary={
            <Rows
              empty={empty}
              rows={[
                [t(`labels.legalName.${profile.account_type}`), profile.legal_name],
                ...(profile.account_type === 'company'
                  ? ([[t('labels.tradeName'), profile.trade_name]] as [string, string | null][])
                  : []),
                [
                  t(`labels.taxId.${kind}`),
                  profile.tax_id ? formatTaxId(kind, profile.tax_id) : null,
                ],
                [t('accountType.label'), t(`accountType.${profile.account_type}`)],
              ]}
            />
          }
        >
          <IdentificationForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="legalRep"
          title={t('cards.legalRep')}
          action={saveLegalRep}
          canEdit={canEdit && profile.account_type === 'company'}
          summary={
            <Rows
              empty={empty}
              rows={[
                [t('labels.legalRepName'), profile.legal_rep_name],
                [t('labels.legalRepRole'), profile.legal_rep_role],
                [t(`labels.taxId.${country === 'PT' ? 'nif' : 'cpf'}`), profile.legal_rep_tax_id],
                [t('labels.legalRepEmail'), profile.legal_rep_email],
                [t('labels.legalRepPhone'), phoneForInput(profile.legal_rep_phone_e164, country)],
              ]}
            />
          }
        >
          <LegalRepForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="contact"
          title={t('cards.contact')}
          action={saveContact}
          canEdit={canEdit}
          summary={
            <Rows
              empty={empty}
              rows={[
                [t('labels.email'), profile.email],
                [t('labels.phone'), phoneForInput(profile.phone_e164, country)],
              ]}
            />
          }
        >
          <ContactForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="social"
          title={t('cards.social')}
          action={saveSocial}
          canEdit={canEdit}
          summary={
            <Rows empty={empty} rows={[[t('labels.website'), profile.website], ...social]} />
          }
        >
          <SocialForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="address"
          title={t('cards.address')}
          action={saveAddress}
          canEdit={canEdit}
          summary={
            <Rows
              empty={empty}
              rows={[
                [t('labels.postalCode'), profile.postal_code],
                [t('labels.street'), address],
                [t('labels.city'), place],
              ]}
            />
          }
        >
          <AddressForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="segments"
          title={t('cards.segments')}
          action={saveSegments}
          canEdit={canEdit}
          summary={
            <Rows
              empty={empty}
              rows={[
                [
                  t('labels.specialties'),
                  profile.specialties.map((s) => t(`specialties.${s}`)).join(', '),
                ],
                [
                  t('labels.teamSize'),
                  profile.team_size ? t(`teamSize.${profile.team_size}`) : t('teamSize.unset'),
                ],
              ]}
            />
          }
        >
          <SegmentsForm {...props} />
        </ProfileCard>
      </div>
    </div>
  )
}
