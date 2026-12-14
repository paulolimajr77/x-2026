'use client'
// Quem é a pessoa da conversa: ficha, "para quem é?", próximos atendimentos, ligar e cadastrar.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { PatientForm } from '@/components/patients/patient-form'
import { PatientPicker } from '@/components/patients/patient-picker'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  linkContactPatient,
  setConversationSubject,
  type ContactActionResult,
} from '@/lib/contacts/actions'
import type { CountryCode } from '@/lib/country'
import { formatInstant } from '@/lib/dates'
import { initials } from '@/lib/display-name'
import type { SideCandidate, SideData } from '@/lib/inbox/read'
import type { InboxRow } from '@/lib/inbox/types'
import { formatPhone } from '@/lib/patients/phone'
import type { Insurance, LeadChannel, PatientLabel } from '@/lib/patients/schema'
import { useInboxReload } from './InboxShell'

/** O que o "Cadastrar paciente" precisa; null = quem vê não cadastra. */
export type RegisterData = {
  country: CountryCode
  today: string
  channels: LeadChannel[]
  insurances: Insurance[]
  canManageLists: boolean
}

const BOX = 'flex flex-col gap-3 rounded-xl border bg-card p-3'
const TITLE = 'text-[0.72em] font-bold tracking-[0.09em] text-muted-foreground uppercase'

export function PatientSideCard({
  row,
  side,
  timezone,
  canReply,
  canLink,
  register,
}: {
  row: InboxRow
  side: SideData
  timezone: string
  canReply: boolean
  canLink: boolean
  register: RegisterData | null
}) {
  const t = useTranslations('inbox')
  const contactErrors = useTranslations('contacts')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const reloadList = useInboxReload()
  // Cadastro e vínculo não "tocam" a conversa: a lista tem de ser relida por aqui.
  const changed = () => {
    reloadList()
    router.refresh()
  }
  // O cartão existe duas vezes (coluna e painel): o rótulo aponta para o próprio campo.
  const subjectField = useId()
  const [error, setError] = useState<string | null>(null)
  const [linking, setLinking] = useState(false)
  const [picked, setPicked] = useState<PatientLabel | null>(null)
  const [registering, setRegistering] = useState(false)

  const { candidates, hiddenCount, appointments } = side
  const focus = candidates.find((c) => c.id === side.focusId)
  const phone = row.address_kind === 'phone' ? formatPhone(row.address) : null

  const run = async (action: Promise<ContactActionResult>) => {
    const res = await action.catch((): ContactActionResult => ({ ok: false, error: 'generic' }))
    setError(res.ok ? null : (res.error ?? 'generic'))
    if (!res.ok) return false
    changed()
    return true
  }

  const relation = (c: SideCandidate) =>
    c.relation === 'dependent'
      ? t('card.relation.dependent', { name: c.responsibleName ?? '' })
      : t(`card.relation.${c.relation}`)

  return (
    <div className="flex flex-col gap-5" data-testid="patient-card">
      {focus ? (
        <div className={BOX}>
          <div className="flex items-center gap-3">
            <Avatar>
              <AvatarFallback>{initials(focus.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="font-bold break-words text-ink">{focus.name}</p>
              <p className="text-xs text-muted-foreground">
                {focus.age === null ? '' : `${t('card.age', { age: focus.age })} · `}
                {relation(focus)}
              </p>
            </div>
          </div>
          <Button asChild variant="outline">
            <Link href={`/pacientes/${focus.id}`}>{t('card.openRecord')}</Link>
          </Button>
        </div>
      ) : hiddenCount === 0 ? (
        <div className={BOX}>
          <p className="font-bold break-words text-ink">{phone ?? row.shown_name}</p>
          <Badge variant="warn">{t('noPatient')}</Badge>
          <p className="text-sm text-muted-foreground">{t('card.noPatientText')}</p>
          {register ? (
            <Button type="button" onClick={() => setRegistering(true)}>
              {t('card.register')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {hiddenCount > 0 ? (
        <p className="text-sm text-muted-foreground">{t('card.hidden', { count: hiddenCount })}</p>
      ) : null}

      {candidates.length > 1 ? (
        <Field>
          <FieldLabel htmlFor={subjectField}>{t('card.subject')}</FieldLabel>
          <NativeSelect
            id={subjectField}
            disabled={!canReply}
            value={row.subject_patient_id ?? ''}
            onChange={(e) =>
              void run(setConversationSubject(clinic, row.id, e.target.value || null))
            }
          >
            <NativeSelectOption value="">{t('card.subjectNone')}</NativeSelectOption>
            {candidates.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.name} ({relation(c)})
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>
            {t('card.subjectHint', {
              count: candidates.length,
              names: candidates.map((c) => c.name).join(', '),
            })}
          </FieldDescription>
        </Field>
      ) : null}

      {appointments.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className={TITLE}>{t('card.appointments')}</h3>
          <ul className="flex flex-col gap-2">
            {appointments.map((a) => (
              <li key={a.id} className="rounded-lg border bg-card px-3 py-2 text-sm">
                <p className="font-bold">
                  {formatInstant(a.startsAt, locale, timezone, 'weekdayDayMonthTime')}
                </p>
                <p className="text-muted-foreground">
                  {[a.service, a.professional].filter(Boolean).join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canLink ? (
        linking ? (
          <div className="flex flex-col gap-2">
            <PatientPicker
              name="patient"
              label={t('card.linkPick')}
              selected={picked}
              onSelect={setPicked}
            />
            <Button
              type="button"
              disabled={!picked}
              onClick={async () => {
                if (!picked) return
                if (await run(linkContactPatient(clinic, row.contact_id, picked.id))) {
                  setLinking(false)
                  setPicked(null)
                }
              }}
            >
              {t('card.linkConfirm')}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" onClick={() => setLinking(true)}>
            {t('card.link')}
          </Button>
        )
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {contactErrors(`errors.${error}` as never)}
        </p>
      ) : null}

      {!focus && hiddenCount === 0 && register ? (
        <div className="rounded-lg border bg-muted px-3 py-2.5 text-sm">
          <h3 className={TITLE}>{t('card.quickTitle')}</h3>
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">{t('card.quickPhone')}</dt>
            <dd>{phone ?? '—'}</dd>
            <dt className="text-muted-foreground">{t('card.quickName')}</dt>
            <dd>{row.display_name || t('card.quickFromWhatsapp')}</dd>
          </dl>
        </div>
      ) : null}

      {registering && register ? (
        <PatientForm
          {...register}
          // Em E.164: no formato nacional, o cadastro releria o número com o país da clínica.
          initialValues={{
            phone: row.address_kind === 'phone' ? row.address : '',
            full_name: row.display_name ?? '',
          }}
          onClose={() => setRegistering(false)}
          onCreated={changed}
        />
      ) : null}
    </div>
  )
}
