// SÓ SERVIDOR. O que o painel do atendimento mostra (doc 12 §29b), lido com o cliente da sessão e
// SEMPRE filtrado pela clínica ativa conferida no servidor (a RLS confere de novo). O valor só é
// lido para quem tem finance.view ou patients.finance_view, pela função appointment_prices (as
// colunas de preço não são legíveis pela API, 1.32c); para os demais vai só o tipo de cobrança e
// se está pendente ou paga.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { CategoryOption, MethodOption, Money } from '@/components/finance/shared'
import { todayIn } from '@/lib/dates'
import { authorIds, ENTRY_COLUMNS, toFinanceEntry, type EntryRow } from '@/lib/finance/entry-row'
import { loadCategoryOptions, loadMethodOptions } from '@/lib/finance/options'
import { readMemberNames } from '@/lib/finance/read'
import { logError } from '@/lib/observability/log-error'
import type { EntryStatus } from '@/lib/finance/status'
import type { FinanceEntry } from '@/lib/finance/view'
import type { PermissionKey } from '@/lib/permissions/catalog'
import type { PermissionGrant } from '@/lib/permissions/check'
import type { SalePerson } from '@/lib/sales/read'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import type { PriceChange } from './changed-price'
import { loadCancelDeadlineHours } from './late-cancel'
import { localParts } from './range'
import type { ChargeKind } from './read'
import { loadScheduleOptions, type ScheduleOptions } from './schedule-options'
import type { AppointmentStatus } from './slots'
import type { StatusChange } from './status-author'
import { clockTime } from './view'

/** Qual parte da cobrança o lançamento é: o cheio, o sinal ou o restante (1.35). */
export type EntryPart = 'full' | 'deposit' | 'balance'
const PART_ORDER: readonly EntryPart[] = ['full', 'deposit', 'balance']
/** O mesmo select do financeiro, mais a parte do lançamento. */
const ENTRY_WITH_PART = `${ENTRY_COLUMNS}, appointment_part` as const

export type AppointmentDetail = {
  id: string
  /** Como o banco devolve: editar, vincular e excluir o mandam de volta. */
  updatedAt: string
  status: AppointmentStatus
  /** Quem trocou a situação por último; nulo = nasceu Agendado e nunca mudou. */
  statusChange: StatusChange | null
  /** Motivo e observação de Falta ou Desmarcado; nulos nas antigas (1.27). */
  statusReason: { id: string | null; label: string | null; note: string | null }
  /** Instantes em UTC, para lateCancelPreview (1.34). */
  startsAt: string
  createdAt: string
  /** O prazo da clínica em horas; 0 = sem prazo. */
  cancelDeadlineHours: number
  /** "Desmarcado fora do prazo": só com status cancelled. */
  lateCancel: boolean
  /** Até quando o horário espera o pagamento (UTC); só em Aguardando pagamento (1.35). */
  holdUntil: string | null
  /** Marcado sem pagamento pela exceção (1.35): quem e por quê. */
  bookedWithoutPayment: { byName: string; note: string } | null
  cancelRequestedBy: 'patient' | 'clinic' | null
  /** Perda perdoada: quem e por quê. */
  lateCancelWaiver: { byName: string; note: string } | null
  timezone: string
  /** Dia e hora no fuso da clínica. */
  date: string
  time: string
  durationMin: number
  notes: string | null
  patient: { id: string; name: string; preferredName: string | null; phone: string | null }
  service: { id: string; name: string }
  professional: { id: string; name: string }
  room: { id: string; name: string } | null
  chargeKind: ChargeKind
  /** Número da sessão na venda de pacote; nulo fora de pacote ou sem número. */
  session: { number: number; total: number } | null
  saleId: string | null
  /** Do lançamento do próprio atendimento; nulo = não tem. */
  chargeStatus: EntryStatus | null
  seeMoney: boolean
  /** O valor mostrado (o do lançamento, se houver). Nulo para quem não vê o financeiro. */
  priceCents: number | null
  /** O preço avulso gravado no atendimento (o que o formulário edita). Nulo como acima. */
  ownPriceCents: number | null
  /** Preço fora da tabela (1.32-I): quem mudou, quando e por quê. Nulo para quem não vê valores. */
  priceChange: PriceChange | null
  /** O primeiro lançamento (cheio, ou o sinal); com sinal, o restante está em `parts`. */
  entry: FinanceEntry | null
  /** Todos os lançamentos do atendimento, na ordem cheio, sinal, restante (1.35). */
  parts: { part: EntryPart; entry: FinanceEntry }[]
  salesOwner: SalePerson | null
  /** A equipe ativa (responsável pela venda); vazia para quem não edita. */
  members: SalePerson[]
  today: string
  money: Money
  clinicName: string
  /** Só decide o que se mostra: cada ação confere de novo no servidor e no banco. */
  can: {
    edit: boolean
    delete: boolean
    status: 'free' | 'via_record' | 'none'
    sellPackage: boolean
    viewPatient: boolean
    receive: boolean
    reopen: boolean
    viewSale: boolean
    waiveLateCancel: boolean
    /** Pode usar "Marcar sem pagamento" / "Confirmar sem pagamento" (1.35). */
    bookWithoutPayment: boolean
  }
  editOptions: ScheduleOptions | null
  /** Serviços que o paciente tem em pacote/plano ativo com saldo (1.42-l); vazio para quem não edita. */
  heldServiceIds: string[]
  /** Para os painéis do lançamento; nulo para quem não mexe nele. */
  finance: { categories: CategoryOption[]; methods: MethodOption[] } | null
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
  sale_id: string | null
  sales_owner_user_id: string | null
  notes: string | null
  updated_at: string
  status_changed_at: string | null
  status_changed_by: string | null
  status_changed_origin: string | null
  status_reason: string | null
  status_reason_id: string | null
  reason: { label: string } | null
  created_at: string
  cancel_requested_by: 'patient' | 'clinic' | null
  late_cancel: boolean
  late_cancel_waived_by: string | null
  late_cancel_waiver_note: string | null
  payment_hold_until: string | null
  booked_without_payment_note: string | null
  booked_without_payment_by: string | null
}

/** Linha de public.appointment_prices (só volta para quem vê valores). */
type PriceRow = {
  id: string
  price_cents: number | null
  price_note: string | null
  price_changed_by: string | null
  price_changed_at: string | null
}

type Person = { user_id: string; display_name: string | null; status: string }

const COLUMNS =
  'id, patient_id, service_id, room_id, professional_user_id, starts_at, duration_min, status, charge_kind, sale_id, sales_owner_user_id, notes, updated_at, status_changed_at, status_changed_by, status_changed_origin, status_reason, status_reason_id, reason:appointment_status_reasons(label), created_at, cancel_requested_by, late_cancel, late_cancel_waived_by, late_cancel_waiver_note, payment_hold_until, booked_without_payment_note, booked_without_payment_by'

function fail(what: string, error: { message: string }): never {
  throw new Error(`Atendimento: falha ao ler ${what}: ${error.message}`)
}

/** O que o atendimento já usa continua na lista, mesmo inativo ou arquivado. */
const including = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id) ? list : [...list, item]

/** Mesma regra de `serviceRefusal` (edit-actions): venda não cancelada com `unscheduled > 0`. */
async function readHeldServiceIds(
  db: AppSupabaseClient,
  orgId: string,
  patientId: string,
): Promise<string[]> {
  const sales = await db
    .from('sales')
    .select('id, service_id')
    .eq('organization_id', orgId)
    .eq('patient_id', patientId)
    .is('cancelled_at', null)
  if (sales.error) fail('as vendas do paciente', sales.error)
  const list = sales.data ?? []
  if (list.length === 0) return []
  const balances = await db.rpc('sale_balances', {
    p_org: orgId,
    p_sale_ids: list.map((s) => s.id),
  })
  if (balances.error) fail('o saldo das vendas', balances.error)
  const open = new Set((balances.data ?? []).filter((b) => b.unscheduled > 0).map((b) => b.sale_id))
  return [...new Set(list.filter((s) => open.has(s.id)).map((s) => s.service_id))]
}

/** Nulo = o atendimento não existe para quem pergunta (outra clínica ou fora do alcance). */
export async function loadAppointmentDetail(
  db: AppSupabaseClient,
  org: ActiveOrg,
  userId: string,
  grants: ReadonlyMap<PermissionKey, PermissionGrant>,
  appointmentId: string,
  unknown: { patient: string; professional: string; service: string },
): Promise<AppointmentDetail | null> {
  const seeMoney = grants.has('finance.view') || grants.has('patients.finance_view')
  const found = await db
    .from('appointments')
    .select(COLUMNS)
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) fail('o atendimento', found.error)
  const row = found.data as Row | null
  if (!row) return null

  const covers = (key: PermissionKey) => {
    const grant = grants.get(key)
    return !!grant && (grant.scope === 'team' || row.professional_user_id === userId)
  }
  const canEdit = covers('agenda.edit')
  const level = covers('agenda.change_status')
    ? grants.get('agenda.change_status')?.level
    : undefined

  const [
    labels,
    service,
    room,
    directory,
    chargeStatus,
    entryRead,
    options,
    sessionRead,
    prices,
    cancelDeadlineHours,
  ] = await Promise.all([
    db.rpc('patient_labels', { p_org: org.id, p_ids: [row.patient_id] }),
    db
      .from('services')
      .select('id, name, duration_min')
      .eq('id', row.service_id)
      .eq('organization_id', org.id)
      .maybeSingle(),
    row.room_id
      ? db
          .from('rooms')
          .select('id, name')
          .eq('id', row.room_id)
          .eq('organization_id', org.id)
          .maybeSingle()
      : null,
    db.rpc('org_directory', { p_org: org.id }),
    db.rpc('appointment_charge_status', { p_org: org.id, p_appointment_id: row.id }),
    seeMoney
      ? db
          .from('finance_entries')
          .select(ENTRY_WITH_PART)
          .eq('appointment_id', row.id)
          .eq('organization_id', org.id)
      : null,
    canEdit ? loadScheduleOptions(db, org, userId, grants, 'agenda.edit') : null,
    row.charge_kind === 'package' && row.sale_id !== null
      ? db.rpc('session_numbers', { p_org: org.id, p_appointment_ids: [row.id] })
      : null,
    // Só para quem vê valores: o preço e, se saiu da tabela, quem mudou e por quê (1.32-I).
    seeMoney ? db.rpc('appointment_prices', { p_org: org.id, p_ids: [row.id] }) : null,
    loadCancelDeadlineHours(db, org.id),
  ])
  if (labels.error) fail('o paciente', labels.error)
  if (service.error) fail('o serviço', service.error)
  if (room?.error) fail('a sala', room.error)
  if (directory.error) fail('a equipe', directory.error)
  if (chargeStatus.error) fail('a situação da cobrança', chargeStatus.error)
  if (entryRead?.error) fail('o lançamento', entryRead.error)
  if (prices?.error) fail('o preço', prices.error)
  const price = seeMoney
    ? (((prices?.data ?? []) as PriceRow[]).find((p) => p.id === row.id) ?? null)
    : null
  // A conta da sessão não derruba o painel: sem ela o atendimento aparece só como "Pacote".
  if (sessionRead?.error) {
    logError(new Error(`agenda: sessão do pacote: ${sessionRead.error.message}`), {
      route: 'agenda',
      orgId: org.id,
    })
  }

  const label = (
    labels.data as { full_name: string; preferred_name: string | null; phone_e164: string | null }[]
  )[0]
  const patientName = label?.full_name ?? unknown.patient
  const people = directory.data as Person[]
  const nameOf = (id: string) =>
    people.find((p) => p.user_id === id)?.display_name ?? unknown.professional
  const serviceRow = service.data as { id: string; name: string; duration_min: number } | null
  const serviceName = serviceRow?.name ?? unknown.service
  const roomRow = (room?.data ?? null) as { id: string; name: string } | null
  const sessionRow = (
    (sessionRead?.data ?? []) as {
      appointment_id: string
      session_number: number
      session_total: number
    }[]
  )[0]

  // Cheio, ou sinal e restante (1.35): em ordem fixa; o valor do atendimento é a soma deles.
  const entryRows = (
    (entryRead?.data ?? []) as (EntryRow & { appointment_part: EntryPart })[]
  ).sort((a, b) => PART_ORDER.indexOf(a.appointment_part) - PART_ORDER.indexOf(b.appointment_part))
  const entryMembers = await readMemberNames(db, org.id, entryRows.flatMap(authorIds))
  const parts = entryRows.map((r) => ({
    part: r.appointment_part,
    entry: toFinanceEntry(r, { patientName, members: entryMembers, org }),
  }))
  const entry = parts[0]?.entry ?? null

  // Nomes de quem trocou a situação e de quem tirou o preço da tabela (1.32-I), inclusive de quem
  // já saiu da equipe; pelo leitor de nomes (memberships só mostra a própria linha).
  const priceAuthorId = price?.price_changed_at ? (price.price_changed_by ?? null) : null
  const nameIds = [
    row.status_changed_by,
    priceAuthorId,
    row.late_cancel_waived_by,
    row.booked_without_payment_by,
  ].filter((id): id is string => !!id)
  const names = nameIds.length > 0 ? await readMemberNames(db, org.id, nameIds) : null
  const author = row.status_changed_by ? names?.get(row.status_changed_by) : undefined
  const priceAuthor = priceAuthorId ? names?.get(priceAuthorId) : undefined

  const receive = grants.has('finance.edit')
  const reopen = receive || grants.has('patients.finance_edit')
  const finance =
    entry && reopen
      ? {
          categories: await loadCategoryOptions(db, org.id),
          methods: await loadMethodOptions(db, org),
        }
      : null

  const editOptions = options && {
    ...options,
    services: including(options.services, {
      id: row.service_id,
      name: serviceName,
      durationMin: serviceRow?.duration_min ?? row.duration_min,
      singlePriceCents: null,
      packageOnly: false,
      // O serviço da própria marcação fica na lista de qualquer jeito (o painel o inclui).
      sellsSingle: false,
      professionalIds: null,
    }),
    professionals: including(options.professionals, {
      id: row.professional_user_id,
      name: nameOf(row.professional_user_id),
    }),
    rooms: roomRow ? including(options.rooms, roomRow) : options.rooms,
  }

  const { day, minutes } = localParts(new Date(row.starts_at), org.timezone)
  return {
    id: row.id,
    updatedAt: row.updated_at,
    status: row.status,
    statusChange: row.status_changed_at
      ? {
          at: row.status_changed_at,
          byName: author?.name ?? null,
          origin: row.status_changed_origin,
        }
      : null,
    statusReason: {
      id: row.status_reason_id,
      label: row.reason?.label ?? null,
      note: row.status_reason,
    },
    startsAt: row.starts_at,
    createdAt: row.created_at,
    cancelDeadlineHours,
    lateCancel: row.late_cancel,
    holdUntil: row.payment_hold_until,
    bookedWithoutPayment: row.booked_without_payment_note
      ? {
          byName: names?.get(row.booked_without_payment_by ?? '')?.name ?? unknown.professional,
          note: row.booked_without_payment_note,
        }
      : null,
    cancelRequestedBy: row.cancel_requested_by,
    lateCancelWaiver: row.late_cancel_waived_by
      ? {
          byName: names?.get(row.late_cancel_waived_by)?.name ?? unknown.professional,
          note: row.late_cancel_waiver_note ?? '',
        }
      : null,
    timezone: org.timezone,
    date: day,
    time: clockTime(minutes),
    durationMin: row.duration_min,
    notes: row.notes,
    patient: {
      id: row.patient_id,
      name: patientName,
      preferredName: label?.preferred_name?.trim() || null,
      phone: label?.phone_e164 ?? null,
    },
    service: { id: row.service_id, name: serviceName },
    professional: { id: row.professional_user_id, name: nameOf(row.professional_user_id) },
    room: roomRow,
    chargeKind: row.charge_kind,
    session: sessionRow
      ? { number: sessionRow.session_number, total: sessionRow.session_total }
      : null,
    saleId: row.sale_id,
    chargeStatus: (chargeStatus.data as EntryStatus | null) || null,
    seeMoney,
    priceCents: seeMoney
      ? parts.length > 0
        ? parts.reduce((sum, p) => sum + p.entry.amountCents, 0)
        : (price?.price_cents ?? null)
      : null,
    ownPriceCents: price?.price_cents ?? null,
    priceChange: price?.price_changed_at
      ? {
          at: price.price_changed_at,
          byName: priceAuthor?.name ?? unknown.professional,
          note: price.price_note ?? null,
        }
      : null,
    entry,
    parts,
    salesOwner: row.sales_owner_user_id
      ? { id: row.sales_owner_user_id, name: nameOf(row.sales_owner_user_id) }
      : null,
    members: canEdit
      ? people
          .filter((p) => p.status === 'active')
          .map((p) => ({ id: p.user_id, name: p.display_name ?? unknown.professional }))
      : [],
    today: todayIn(org.timezone),
    money: { currency: org.currency, locale: org.locale },
    clinicName: org.name,
    can: {
      edit: canEdit,
      delete: covers('agenda.delete'),
      status: level === 'free' ? 'free' : level === 'via_record' ? 'via_record' : 'none',
      sellPackage: canEdit && grants.has('sales.create'),
      viewPatient: grants.has('patients.view'),
      receive,
      reopen,
      viewSale: grants.has('sales.view') || grants.has('patients.packages_view'),
      waiveLateCancel: grants.has('agenda.waive_late_cancel'),
      bookWithoutPayment: grants.has('agenda.book_without_payment'),
    },
    editOptions,
    heldServiceIds: editOptions ? await readHeldServiceIds(db, org.id, row.patient_id) : [],
    finance,
  }
}
