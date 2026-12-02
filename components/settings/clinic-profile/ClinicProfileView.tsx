import { FileText, MapPin, MessageCircle, Plug, Sparkles, Users } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { ShellAvatar } from '@/components/layout/ClinicCard'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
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
import { AddValue, ProfileCard } from './ProfileCard'

// Em qual cartão se completa cada dado que falta.
const CARD_OF: Record<MissingField, string> = {
  legal_name: 'identification',
  tax_id: 'identification',
  email: 'contact',
  phone: 'contact',
  address: 'address',
}

const REQUIRED_TOTAL = Object.keys(CARD_OF).length

type Row = [label: string, value: React.ReactNode]

/** Pares nome/valor. Vazio: "+ Adicionar" para quem edita; senão, "Não informado". */
function Rows({ rows, empty, canAdd }: { rows: Row[]; empty: string; canAdd: boolean }) {
  return (
    <dl className="grid grid-cols-[minmax(6.5rem,9.5em)_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
      {rows.map(([label, value]) => {
        const filled = typeof value === 'string' ? Boolean(value.trim()) : Boolean(value)
        return (
          <div key={label} className="contents">
            <dt className="break-words text-muted-foreground">{label}</dt>
            <dd className="min-w-0 font-semibold break-words text-ink">
              {filled ? value : canAdd ? <AddValue field={label} /> : empty}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

export async function ClinicProfileView({
  profile,
  country,
  clinicName,
  currency,
  canEdit,
}: {
  profile: ClinicProfile
  country: CountryCode
  clinicName: string
  currency: string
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
    (name): Row => [t(`labels.${name}`), profile[name]],
  )
  const locale = await getLocale()
  const displayName = profile.trade_name?.trim() || profile.legal_name?.trim() || clinicName
  const facts = [
    profile.email,
    new Intl.DisplayNames(locale, { type: 'region' }).of(country),
    new Intl.DisplayNames(locale, { type: 'currency' }).of(currency),
  ].filter(Boolean)
  const missingIn = (card: string) => missing.filter((m) => CARD_OF[m] === card).length
  const rows = (list: Row[], canAdd = canEdit) => <Rows empty={empty} canAdd={canAdd} rows={list} />

  return (
    <div className="flex flex-col gap-4">
      <section aria-label={t('title')}>
        <Card>
          <CardContent className="flex flex-wrap items-center gap-5">
            <span className="flex-none [&_[data-slot=avatar-fallback]]:font-heading [&_[data-slot=avatar-fallback]]:text-[1.35em] [&_[data-slot=avatar]]:size-[68px]">
              <ShellAvatar name={displayName} />
            </span>
            <div className="min-w-0 flex-1 basis-60">
              <div className="flex flex-wrap items-center gap-2">
                <p
                  className="max-w-full truncate font-heading text-[1.35em] font-bold text-ink"
                  data-testid="profile-name"
                >
                  {displayName}
                </p>
                <Badge variant="brand">{t(`accountType.${profile.account_type}`)}</Badge>
              </div>
              <p className="mt-1 break-words text-muted-foreground">{facts.join(' · ')}</p>
            </div>
            {missing.length > 0 ? (
              <Alert
                variant="warn"
                role="note"
                className="flex w-full flex-col items-stretch gap-2 desk:w-72"
                data-testid="profile-missing"
              >
                <AlertTitle className="font-bold">
                  {t('missing', { count: missing.length })}
                </AlertTitle>
                <Progress
                  aria-label={t('progressLabel')}
                  value={REQUIRED_TOTAL - missing.length}
                  max={REQUIRED_TOTAL}
                  className="bg-card"
                />
                <AlertDescription>
                  {missing.map((m) => t(`fields.${m}`)).join(', ')}
                </AlertDescription>
                {canEdit ? (
                  <Button asChild className="no-underline!">
                    <a href={`#card-${CARD_OF[missing[0]]}`}>{t('completeLink')}</a>
                  </Button>
                ) : null}
              </Alert>
            ) : (
              <Badge variant="ok" data-testid="profile-complete">
                {t('complete')}
              </Badge>
            )}
          </CardContent>
        </Card>
      </section>

      {!canEdit ? <p className="text-sm text-muted-foreground">{t('readOnly')}</p> : null}

      <div className="grid items-start gap-4 desk:grid-cols-2">
        <ProfileCard
          id="identification"
          title={t('cards.identification')}
          icon={<FileText />}
          missing={missingIn('identification')}
          action={saveIdentification}
          canEdit={canEdit}
          summary={rows([
            [t(`labels.legalName.${profile.account_type}`), profile.legal_name],
            ...(profile.account_type === 'company'
              ? ([[t('labels.tradeName'), profile.trade_name]] as Row[])
              : []),
            [t(`labels.taxId.${kind}`), profile.tax_id ? formatTaxId(kind, profile.tax_id) : null],
            [t('accountType.label'), t(`accountType.${profile.account_type}`)],
          ])}
        >
          <IdentificationForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="legalRep"
          title={t('cards.legalRep')}
          icon={<Users />}
          action={saveLegalRep}
          canEdit={canEdit && profile.account_type === 'company'}
          summary={rows(
            [
              [t('labels.legalRepName'), profile.legal_rep_name],
              [t('labels.legalRepRole'), profile.legal_rep_role],
              [t(`labels.taxId.${country === 'PT' ? 'nif' : 'cpf'}`), profile.legal_rep_tax_id],
              [t('labels.legalRepEmail'), profile.legal_rep_email],
              [t('labels.legalRepPhone'), phoneForInput(profile.legal_rep_phone_e164, country)],
            ],
            canEdit && profile.account_type === 'company',
          )}
        >
          <LegalRepForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="contact"
          title={t('cards.contact')}
          icon={<MessageCircle />}
          missing={missingIn('contact')}
          action={saveContact}
          canEdit={canEdit}
          summary={rows([
            [t('labels.email'), profile.email],
            [t('labels.phone'), phoneForInput(profile.phone_e164, country)],
          ])}
        >
          <ContactForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="social"
          title={t('cards.social')}
          icon={<Plug />}
          action={saveSocial}
          canEdit={canEdit}
          summary={rows([[t('labels.website'), profile.website], ...social])}
        >
          <SocialForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="address"
          title={t('cards.address')}
          icon={<MapPin />}
          missing={missingIn('address')}
          action={saveAddress}
          canEdit={canEdit}
          summary={rows([
            [t('labels.postalCode'), profile.postal_code],
            [t('labels.street'), address],
            [t('labels.city'), place],
          ])}
        >
          <AddressForm {...props} />
        </ProfileCard>

        <ProfileCard
          id="segments"
          title={t('cards.segments')}
          icon={<Sparkles />}
          action={saveSegments}
          canEdit={canEdit}
          summary={rows([
            [
              t('labels.specialties'),
              profile.specialties.length > 0 ? (
                <span className="flex flex-wrap gap-1.5">
                  {profile.specialties.map((s) => (
                    <Badge key={s} variant="brand" className="whitespace-normal">
                      {t(`specialties.${s}`)}
                    </Badge>
                  ))}
                </span>
              ) : null,
            ],
            [t('labels.teamSize'), profile.team_size ? t(`teamSize.${profile.team_size}`) : null],
          ])}
        >
          <SegmentsForm {...props} />
        </ProfileCard>
      </div>
    </div>
  )
}
