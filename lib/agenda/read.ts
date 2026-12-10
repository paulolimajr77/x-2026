// SÓ SERVIDOR. O que a tela da agenda mostra, lido com o cliente da sessão e SEMPRE filtrado pela
// clínica ativa conferida no servidor (a RLS confere de novo). O valor do atendimento não é
// buscado: a grade mostra só o tipo de cobrança.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import {
  effectiveHolidays,
  isoWeekday,
  type BusinessHours,
  type ClinicHolidayRow,
  type EffectiveHoliday,
} from '@/lib/clinic/holidays'
import { logError } from '@/lib/observability/log-error'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { BlockSpan } from './grid-move'
import { localParts, viewRange, type AgendaView } from './range'
import { hideCancelledOfArchived } from './hide-archived'
import { loadBookingPayment, type BookingPaymentRule } from './booking-payment'
import { chunk, loadSessionNumbers, type SessionNumber } from './sessions'
import type { AppointmentStatus } from './slots'
import {
  addDaysISO,
  collectPages,
  isAgendaView,
  monthShift,
  professionalOptions,
  type AgendaQuery,
  type DirectoryEntry,
  type Professional,
} from './view'

/** 'pending' = "Cobrança a definir" (1.10c). */
export type ChargeKind = 'single' | 'courtesy' | 'package' | 'plan' | 'pending'

export type AgendaAppointment = {
  id: string
  day: string
  startMin: number
  durationMin: number
  status: AppointmentStatus
  /** Motivo de falta ou desmarcação; nulo nas outras situações e nas antigas (1.27). */
  reason: string | null
  /** Desmarcado fora do prazo (1.34). */
  lateCancel: boolean
  /** Até quando o horário espera o pagamento (UTC); só em Aguardando pagamento (1.35). */
  holdUntil: string | null
  charge: ChargeKind
  professionalId: string
  serviceId: string
  roomId: string | null
  /** Fim do atendimento em UTC: o selo "Sem registro" compara com o agora. */
  endsAt: string
  /** O que a tela viu: a remarcação só grava se continuar igual. */
  updatedAt: string
  patient: string
  /** Como chamar o paciente no cartão estreito. */
  patientShort: string
  service: string
  /** Número da sessão na venda de pacote; nulo fora de pacote ou sem número. */
  session: SessionNumber | null
}

export type AgendaBlock = BlockSpan & {
  id: string
  professionalId: string
  reason: string | null
  seriesId: string | null
  /** A versão que a tela viu: a edição a manda de volta. */
  updatedAt: string
  /** A gravação mais nova da série (nulo = bloqueio avulso). */
  seriesUpdatedAt: string | null
}

export type AgendaDay = {
  date: string
  /** Dia da semana sem expediente. */
  closed: boolean
  holiday: string | null
  /** Minutos de expediente (0 em dia fechado ou feriado). */
  openMin: number
}

export type AgendaMiniDay = { date: string; closed: boolean; holiday: string | null; count: number }

export type AgendaRoom = { id: string; name: string; capacity: number | null; archived: boolean }

export type AgendaData = {
  /** Visão escolhida (endereço ou preferência); nula = automática. */
  requested: AgendaView | null
  anchor: string
  today: string
  month: string
  /** Os dias carregados: os da visão, ou a semana quando a visão é automática. */
  days: AgendaDay[]
  appointments: AgendaAppointment[]
  /** Bloqueios que tocam o período carregado. */
  blocks: AgendaBlock[]
  professionals: Professional[]
  rooms: AgendaRoom[]
  /** Serviços que são aula em grupo (a grade junta a turma num cartão). */
  groupServiceIds: string[]
  hours: BusinessHours[]
  miniDays: AgendaMiniDay[]
  /** A regra "Pagamento antes de marcar" da clínica (1.35): o Agendar avisa pelo valor do serviço. */
  bookingPayment: BookingPaymentRule
}

type Row = {
  id: string
  patient_id: string
  service_id: string
  room_id: string | null
  professional_user_id: string
  starts_at: string
  duration_min: number
  status: AppointmentStatus
  charge_kind: ChargeKind
  updated_at: string
  reason: { label: string } | null
  late_cancel: boolean
  payment_hold_until: string | null
}

type BlockRow = {
  id: string
  professional_user_id: string
  starts_at: string
  ends_at: string
  reason: string | null
  series_id: string | null
  updated_at: string
}

type Label = { id: string; full_name: string; preferred_name: string | null }

export type AgendaNames = {
  /** Nome de um feriado do país (chave do catálogo). */
  holiday: (key: string) => string
  customHoliday: string
  patient: string
  professional: string
  service: string
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`Agenda: falha ao ler ${what}: ${error.message}`)
}

/** A visão inicial guardada no vínculo da própria pessoa NA clínica ativa; nula = automática. */
export async function loadDefaultView(
  db: AppSupabaseClient,
  orgId: string,
  userId: string,
): Promise<AgendaView | null> {
  const { data, error } = await db
    .from('memberships')
    .select('agenda_default_view')
    .eq('organization_id', orgId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle()
  if (error) fail('a preferência', error)
  const view = (data as { agenda_default_view: string } | null)?.agenda_default_view
  return isAgendaView(view) ? view : null
}

export async function loadAgenda(
  db: AppSupabaseClient,
  {
    org,
    query,
    requested,
    today,
    viewer,
    names,
  }: {
    org: ActiveOrg
    query: AgendaQuery
    requested: AgendaView | null
    today: string
    viewer: { scope: 'own' | 'team'; userId: string }
    names: AgendaNames
  },
): Promise<AgendaData> {
  const range = viewRange(requested ?? 'week', query.anchor, org.timezone)
  const monthStart = `${query.month}-01`
  const monthEnd = addDaysISO(`${monthShift(query.month, 1)}-01`, -1)

  // Pré-marcação vencida sai da agenda antes de ler (1.35); o cron da VPS faz o mesmo a cada 5 min.
  const expired = await db.rpc('expire_payment_holds_for', { p_org: org.id })
  if (expired.error) fail('as marcações vencidas', expired.error)

  const [
    allRows,
    blockRows,
    hoursRes,
    holidaysRes,
    directoryRes,
    roomsRes,
    countsRes,
    groupServicesRes,
    bookingPayment,
  ] = await Promise.all([
    collectPages<Row>(async (from, to) => {
      const { data, error } = await db
        .from('appointments')
        .select(
          'id, patient_id, service_id, room_id, professional_user_id, starts_at, duration_min, status, charge_kind, updated_at, reason:appointment_status_reasons(label), late_cancel, payment_hold_until',
        )
        .eq('organization_id', org.id)
        .gte('starts_at', range.from.toISOString())
        .lt('starts_at', range.to.toISOString())
        .order('starts_at')
        .order('id')
        .range(from, to)
      if (error) fail('os atendimentos', error)
      return data as Row[]
    }),
    collectPages<BlockRow>(async (from, to) => {
      const { data, error } = await db
        .from('agenda_blocks')
        .select('id, professional_user_id, starts_at, ends_at, reason, series_id, updated_at')
        .eq('organization_id', org.id)
        .gt('ends_at', range.from.toISOString())
        .lt('starts_at', range.to.toISOString())
        .order('starts_at')
        .order('id')
        .range(from, to)
      if (error) fail('os bloqueios', error)
      return data as BlockRow[]
    }),
    db
      .from('business_hours')
      .select('weekday, is_open, opens_at, closes_at')
      .eq('organization_id', org.id),
    db
      .from('clinic_holidays')
      .select('kind, holiday_key, name, month, day')
      .eq('organization_id', org.id),
    db.rpc('org_directory', { p_org: org.id }),
    db
      .from('rooms')
      .select('id, name, capacity, archived_at')
      .eq('organization_id', org.id)
      .order('name')
      .order('id'),
    db.rpc('agenda_day_counts', { p_org: org.id, p_from: monthStart, p_to: monthEnd }),
    db.from('services').select('id').eq('organization_id', org.id).eq('is_group_class', true),
    loadBookingPayment(db, org.id),
  ])
  if (hoursRes.error) fail('os horários', hoursRes.error)
  if (holidaysRes.error) fail('os feriados', holidaysRes.error)
  if (directoryRes.error) fail('a equipe', directoryRes.error)
  if (roomsRes.error) fail('as salas', roomsRes.error)
  if (countsRes.error) fail('as contagens', countsRes.error)
  if (groupServicesRes.error) fail('as aulas em grupo', groupServicesRes.error)

  // Paciente excluído (arquivado): o desmarcado dele some da agenda (1.11-fix).
  const cancelledPatients = [
    ...new Set(allRows.filter((r) => r.status === 'cancelled').map((r) => r.patient_id)),
  ]
  const archivedPatients = new Set<string>()
  for (const ids of chunk(cancelledPatients)) {
    const { data, error } = await db.rpc('archived_patient_ids', { p_org: org.id, p_ids: ids })
    if (error) fail('os pacientes excluídos', error)
    for (const id of (data ?? []) as string[]) archivedPatients.add(id)
  }
  const rows = hideCancelledOfArchived(allRows, archivedPatients)

  // Números das sessões: só os atendimentos de pacote que a grade carregou.
  const packageIds = rows.filter((r) => r.charge_kind === 'package').map((r) => r.id)
  const sessions = await loadSessionNumbers(
    packageIds,
    (ids) => db.rpc('session_numbers', { p_org: org.id, p_appointment_ids: ids }),
    (error) =>
      logError(new Error(`agenda: sessões do pacote: ${error.message}`), {
        route: 'agenda',
        orgId: org.id,
      }),
  )

  // Nomes de paciente (só os que a pessoa pode ver) e de serviço, em lotes.
  const patientIds = [...new Set(rows.map((r) => r.patient_id))]
  const serviceIds = [...new Set(rows.map((r) => r.service_id))]
  const patients = new Map<string, Label>()
  const services = new Map<string, string>()
  const BATCH = 200
  for (let i = 0; i < patientIds.length; i += BATCH) {
    const { data, error } = await db.rpc('patient_labels', {
      p_org: org.id,
      p_ids: patientIds.slice(i, i + BATCH),
    })
    if (error) fail('os pacientes', error)
    for (const p of data as Label[]) patients.set(p.id, p)
  }
  for (let i = 0; i < serviceIds.length; i += BATCH) {
    const { data, error } = await db
      .from('services')
      .select('id, name')
      .eq('organization_id', org.id)
      .in('id', serviceIds.slice(i, i + BATCH))
    if (error) fail('os serviços', error)
    for (const s of data as { id: string; name: string }[]) services.set(s.id, s.name)
  }

  const appointments: AgendaAppointment[] = rows.map((r) => {
    const { day, minutes } = localParts(new Date(r.starts_at), org.timezone)
    const patient = patients.get(r.patient_id)
    const name = patient?.full_name ?? names.patient
    return {
      id: r.id,
      day,
      startMin: minutes,
      durationMin: r.duration_min,
      endsAt: new Date(new Date(r.starts_at).getTime() + r.duration_min * 60_000).toISOString(),
      status: r.status,
      reason: r.reason?.label ?? null,
      lateCancel: r.late_cancel,
      holdUntil: r.payment_hold_until,
      charge: r.charge_kind,
      updatedAt: r.updated_at,
      professionalId: r.professional_user_id,
      serviceId: r.service_id,
      roomId: r.room_id,
      patient: name,
      patientShort: patient?.preferred_name?.trim() || name.split(/\s+/)[0],
      service: services.get(r.service_id) ?? names.service,
      session: sessions.get(r.id) ?? null,
    }
  })

  // A versão de cada série à vista, inclusive de datas fora do período mostrado.
  const seriesVersions = new Map<string, string>()
  const seriesIds = [...new Set(blockRows.flatMap((b) => (b.series_id ? [b.series_id] : [])))]
  if (seriesIds.length > 0) {
    const rows = await collectPages<{ series_id: string; updated_at: string }>(async (from, to) => {
      const { data, error } = await db
        .from('agenda_blocks')
        .select('series_id, updated_at')
        .eq('organization_id', org.id)
        .in('series_id', seriesIds)
        .order('updated_at')
        .order('id')
        .range(from, to)
      if (error) fail('a versão da série de bloqueios', error)
      return data as { series_id: string; updated_at: string }[]
    })
    // A maior updated_at de cada série vence (texto original do banco, comparado como instante).
    for (const r of rows) {
      const seen = seriesVersions.get(r.series_id)
      if (seen === undefined || Date.parse(r.updated_at) > Date.parse(seen)) {
        seriesVersions.set(r.series_id, r.updated_at)
      }
    }
  }
  const blocks: AgendaBlock[] = blockRows.map((b) => {
    const start = localParts(new Date(b.starts_at), org.timezone)
    const end = localParts(new Date(b.ends_at), org.timezone)
    return {
      id: b.id,
      professionalId: b.professional_user_id,
      startDay: start.day,
      startMin: start.minutes,
      endDay: end.day,
      endMin: end.minutes,
      reason: b.reason,
      seriesId: b.series_id,
      updatedAt: b.updated_at,
      seriesUpdatedAt: b.series_id ? (seriesVersions.get(b.series_id) ?? null) : null,
    }
  })

  const hours = hoursRes.data as BusinessHours[]
  const holidayRows = holidaysRes.data as ClinicHolidayRow[]
  const byYear = new Map<number, EffectiveHoliday[]>()
  const holidayOf = (date: string) => {
    const year = Number(date.slice(0, 4))
    let list = byYear.get(year)
    if (!list) byYear.set(year, (list = effectiveHolidays(org.country, year, holidayRows)))
    const found = list.find((h) => h.date === date)
    if (!found) return null
    return found.kind === 'custom'
      ? (found.name ?? names.customHoliday)
      : names.holiday(found.key ?? '')
  }
  const dayOf = (date: string): AgendaDay => {
    const row = hours.find((h) => h.weekday === isoWeekday(date))
    const closed = !row?.is_open
    const holiday = holidayOf(date)
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
    const openMin =
      closed || holiday || !row?.opens_at || !row.closes_at
        ? 0
        : minutes(row.closes_at) - minutes(row.opens_at)
    return { date, closed, holiday, openMin }
  }

  const counts = new Map(
    (countsRes.data as { day: string; appointments: number }[]).map((c) => [c.day, c.appointments]),
  )
  const miniDays: AgendaMiniDay[] = []
  for (let date = monthStart; date <= monthEnd; date = addDaysISO(date, 1)) {
    const { closed, holiday } = dayOf(date)
    miniDays.push({ date, closed, holiday, count: counts.get(date) ?? 0 })
  }

  const roomRows = roomsRes.data as {
    id: string
    name: string
    capacity: number | null
    archived_at: string | null
  }[]

  return {
    requested,
    anchor: query.anchor,
    today,
    month: query.month,
    days: range.days.map(dayOf),
    appointments,
    blocks,
    professionals: professionalOptions(
      directoryRes.data as DirectoryEntry[],
      [...appointments, ...blocks].map((item) => item.professionalId),
      viewer,
      names.professional,
    ),
    rooms: roomRows.map((r) => ({
      id: r.id,
      name: r.name,
      capacity: r.capacity,
      archived: r.archived_at !== null,
    })),
    groupServiceIds: groupServicesRes.data.map((s) => s.id),
    hours,
    miniDays,
    bookingPayment,
  }
}
