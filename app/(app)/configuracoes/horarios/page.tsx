import { getLocale, getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { BookingPaymentCard } from '@/components/settings/hours/BookingPaymentCard'
import { CancelDeadlineCard } from '@/components/settings/hours/CancelDeadlineCard'
import { HolidaysCard, type HolidayItem } from '@/components/settings/hours/HolidaysCard'
import { HoursCard, type DayView } from '@/components/settings/hours/HoursCard'
import { HoursHeader } from '@/components/settings/hours/HoursHeader'
import { StatusReasonsCard } from '@/components/settings/hours/StatusReasonsCard'
import { loadBookingPayment } from '@/lib/agenda/booking-payment'
import { loadCancelDeadlineHours } from '@/lib/agenda/late-cancel'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { effectiveHolidays, type ClinicHolidayRow } from '@/lib/clinic/holidays'
import { WEEKDAYS, trimTime } from '@/lib/clinic/hours'
import { getCountryConfig } from '@/lib/country'
import { monthNames, todayIn } from '@/lib/dates'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// Horários e feriados (doc 12 §20b e §41). Confere a clínica ativa e clinic_settings.hours_view
// no servidor; o banco confere de novo (RLS).
export default async function HoursPage({
  searchParams,
}: {
  searchParams: Promise<{ ano?: string }>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  if (!grants.has('clinic_settings.hours_view')) {
    const first = visibleSettingsGroups(menuCan(grants))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  // "Hoje" no fuso da clínica; ?ano= escolhe outro ano (2000 a 2100).
  const currentYear = Number(todayIn(org.timezone).slice(0, 4))
  const asked = Number((await searchParams).ano)
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= 2100 ? asked : currentYear

  const db = await createSupabaseServerClient()
  const [hoursRes, holidaysRes, settingsRes, reasonsRes] = await Promise.all([
    db
      .from('business_hours')
      .select('weekday, is_open, opens_at, closes_at')
      .eq('organization_id', org.id),
    db
      .from('clinic_holidays')
      .select('id, kind, holiday_key, name, month, day')
      .eq('organization_id', org.id),
    db
      .from('org_settings')
      .select('hours_confirmed_at')
      .eq('organization_id', org.id)
      .maybeSingle(),
    db
      .from('appointment_status_reasons')
      .select('id, label, applies_no_show, applies_cancelled, active, sort')
      .eq('organization_id', org.id)
      .is('system_key', null)
      .order('sort')
      .order('label'),
  ])
  for (const res of [hoursRes, holidaysRes, settingsRes, reasonsRes]) {
    if (res.error) throw new Error(`Horários: falha ao ler: ${res.error.message}`)
  }

  const [cancelDeadlineHours, bookingRule] = await Promise.all([
    loadCancelDeadlineHours(db, org.id),
    loadBookingPayment(db, org.id),
  ])

  const [t, th, locale] = await Promise.all([
    getTranslations('hours'),
    getTranslations('holidays'),
    getLocale(),
  ])
  const hours = hoursRes.data ?? []
  const days: DayView[] = WEEKDAYS.map((weekday) => {
    const row = hours.find((h) => h.weekday === weekday)
    return {
      weekday,
      is_open: row?.is_open ?? false,
      opens: trimTime(row?.opens_at),
      closes: trimTime(row?.closes_at),
    }
  })

  const rows = (holidaysRes.data ?? []) as (ClinicHolidayRow & { id: string })[]
  const holidayName = (key: string) => (th.has(key as never) ? th(key as never) : key)
  const items: HolidayItem[] = effectiveHolidays(org.country, year, rows).map((h) => ({
    date: h.date,
    kind: h.kind,
    key: h.key,
    label: h.kind === 'custom' ? (h.name ?? '') : holidayName(h.key ?? ''),
    id:
      h.kind === 'custom'
        ? rows.find(
            (r) =>
              r.kind === 'custom' &&
              r.month === Number(h.date.slice(5, 7)) &&
              r.day === Number(h.date.slice(8, 10)),
          )?.id
        : undefined,
  }))

  const config = getCountryConfig(org.country)
  const off = new Set(rows.filter((r) => r.kind === 'national_off').map((r) => r.holiday_key))
  const on = new Set(rows.filter((r) => r.kind === 'suggested_on').map((r) => r.holiday_key))
  const candidate = (h: { key: string; date: string }) => ({
    key: h.key,
    date: h.date,
    label: holidayName(h.key),
  })
  const removed = config
    .nationalHolidays(year)
    .filter((h) => off.has(h.key))
    .map(candidate)
  const suggestions = config
    .suggestedHolidays(year)
    .filter((h) => !on.has(h.key))
    .map(candidate)

  const canEdit = grants.has('clinic_settings.hours_edit')
  // Sem ver a agenda nem editar, o banco não entrega a lista: o cartão não aparece.
  const seeReasons = canEdit || grants.has('agenda.view')
  const reasons = (reasonsRes.data ?? []).map((r) => ({
    id: r.id as string,
    label: r.label as string,
    appliesNoShow: r.applies_no_show as boolean,
    appliesCancelled: r.applies_cancelled as boolean,
    active: r.active as boolean,
    sort: r.sort as number,
  }))
  return (
    <ClinicScope orgId={org.id}>
      <HoursHeader needsConfirm={canEdit && !settingsRes.data?.hours_confirmed_at} />
      {!canEdit && !grants.has('clinic_settings.holidays_create') ? (
        <p className="mb-4 text-muted-foreground">{t('readOnly')}</p>
      ) : null}
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <HoursCard days={days} canEdit={canEdit} />
        <HolidaysCard
          year={year}
          items={items}
          removed={removed}
          suggestions={suggestions}
          monthNames={monthNames(locale, 'long')}
          canCreate={grants.has('clinic_settings.holidays_create')}
          canDelete={grants.has('clinic_settings.holidays_delete')}
        />
        {seeReasons ? <StatusReasonsCard reasons={reasons} canEdit={canEdit} /> : null}
        <CancelDeadlineCard hours={cancelDeadlineHours} canEdit={canEdit} />
        <BookingPaymentCard rule={bookingRule} canEdit={canEdit} />
      </div>
    </ClinicScope>
  )
}
