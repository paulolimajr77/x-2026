import { getLocale, getTranslations } from 'next-intl/server'
import { notFound, redirect } from 'next/navigation'
import { AgendaScreen } from '@/components/agenda/agenda-screen'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { loadAgenda, loadDefaultView } from '@/lib/agenda/read'
import { loadScheduleOptions } from '@/lib/agenda/schedule-options'
import { readAgendaQuery, type DateNames } from '@/lib/agenda/view'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { todayIn } from '@/lib/dates'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// Agenda (doc 12 §2 e §46). Confere a clínica ativa e agenda.view no servidor; o banco confere
// de novo (RLS), inclusive o alcance "só os meus".
export default async function AgendaPage({
  searchParams,
}: {
  searchParams: Promise<{ v?: string | string[]; d?: string | string[]; m?: string | string[] }>
}) {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()
  const grant = grants.get('agenda.view')
  if (!grant) notFound()

  const today = todayIn(org.timezone)
  const query = readAgendaQuery(await searchParams, today)
  const db = await createSupabaseServerClient()
  const [t, th, locale, preferred] = await Promise.all([
    getTranslations('agenda'),
    getTranslations('holidays'),
    getLocale(),
    query.view ? null : loadDefaultView(db, org.id, user.id),
  ])

  const data = await loadAgenda(db, {
    org,
    query,
    requested: query.view ?? preferred,
    today,
    viewer: { scope: grant.scope, userId: user.id },
    names: {
      holiday: (key) => (th.has(key as never) ? th(key as never) : key),
      customHoliday: t('customHoliday'),
      patient: t('unknown.patient'),
      professional: t('unknown.professional'),
      service: t('unknown.service'),
    },
  })

  const schedule = await loadScheduleOptions(db, org, user.id, grants)

  // Nomes de data prontos no servidor: o navegador não formata nada por conta própria.
  const monthName = (month: number, style: 'short' | 'long') =>
    new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' })
      .format(new Date(Date.UTC(2027, month, 15)))
      .replace('.', '')
  const months = Array.from({ length: 12 }, (_, i) => i)
  const dateNames: DateNames = {
    weekdays: WEEKDAY_KEYS.map((key) => t(`weekdaysShort.${key}`)),
    monthsShort: months.map((m) => monthName(m, 'short')),
    monthsLong: months.map((m) => capitalize(monthName(m, 'long'))),
  }
  const longDate = capitalize(
    new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format(
      new Date(`${data.anchor}T00:00:00Z`),
    ),
  )

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <AgendaScreen
          data={data}
          names={dateNames}
          longDate={longDate}
          userId={user.id}
          canManageRooms={grants.has('clinic_settings.rooms_view')}
          schedule={schedule}
          access={{
            blocks: {
              create: grants.get('agenda.blocks_create')?.scope ?? null,
              edit: grants.get('agenda.blocks_edit')?.scope ?? null,
              remove: grants.get('agenda.blocks_delete')?.scope ?? null,
            },
            move: grants.get('agenda.edit')?.scope ?? null,
          }}
        />
      </ClinicScope>
    </main>
  )
}
