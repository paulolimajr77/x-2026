'use server'
// Ações de servidor da agenda.
//
// Agendar (doc 12 §15b): confere a clínica ativa e agenda.create, valida, avisa sobre o horário e
// grava pelo public.create_appointment, que não cria dois atendimentos para o mesmo pedido. A
// cobrança escolhida é conferida no servidor e o lançamento nasce no banco. Erro do banco vira
// chave de agenda.schedule.errors.*; o desconhecido vira "generic" e vai para o registro de erros.
//
// "Usar esta visão como padrão" grava no vínculo da própria pessoa com a clínica
// (public.set_my_membership_prefs, a mesma função de Meu perfil). A clínica vem de
// getOrgForWrite() (a ativa; o id da tela só é comparado) e a pessoa é a da sessão. Não há chave
// de permissão: vale para todo membro ativo, e o banco confere.
import { revalidatePath } from 'next/cache'
import { getTranslations } from 'next-intl/server'
import { z } from 'zod'
import { checkPermission, getMyPermissions } from '@/lib/auth/guards'
import { isCivilDay } from '@/lib/finance/schema'
import { logError } from '@/lib/observability/log-error'
import {
  createAuditedServerClient,
  createSupabaseServerClient,
  getSessionUser,
} from '@/lib/supabase/server'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import { courtesyRefused, type ChargeOption } from './charge'
import { loadAppointmentDetail, type AppointmentDetail } from './detail'
import type { MoveTarget } from './grid-move'
import { localParts } from './range'
import {
  APPOINTMENT_STATUSES,
  DURATION_MAX,
  DURATION_MIN,
  readAppointmentEditForm,
  readAppointmentForm,
  type AppointmentState,
} from './schema'
import { priceDecision } from './price'
import { readTablePrice } from './price-read'
import { loadSlotContext } from './slot-context'
import { slotIssues, type SlotIssue } from './slots'
import { cleanNote, needsReason } from './status-reason'
import { toUtc } from './time'
import { clockTime, isAgendaView } from './view'

export type AgendaActionError =
  'accountChanged' | 'clinicChanged' | 'forbidden' | 'invalidValue' | 'generic'

export type AgendaActionResult = { error: AgendaActionError | null }

export async function setDefaultAgendaView(
  renderedOrgId: string,
  renderedUserId: string,
  view: string,
): Promise<AgendaActionResult> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { error: refusal }
  const parsedView = z.string().refine(isAgendaView).safeParse(view)
  const user = await getSessionUser()
  if (!user || user.id !== renderedUserId) return { error: 'accountChanged' }
  if (!parsedView.success) return { error: 'invalidValue' }

  const client = await createAuditedServerClient()
  if (!client) return { error: 'forbidden' }
  const { error } = await client.rpc('set_my_membership_prefs', {
    p_org: org.id,
    p_agenda_color: null,
    p_agenda_default_view: parsedView.data,
  })
  if (error) {
    logError(new Error(`Agenda: visão padrão: ${error.message}`), { route: 'setDefaultAgendaView' })
    return { error: 'generic' }
  }
  revalidatePath('/agenda')
  revalidatePath('/configuracoes/meu-perfil')
  return { error: null }
}

type DbError = { message: string; code?: string }

// Mensagem do banco -> chave de agenda.schedule.errors.*
const DB_ERRORS: [needle: string, key: string][] = [
  ['room_full', 'roomFull'],
  ['sale_exhausted', 'saleExhausted'],
  ['sale_expired', 'saleExpired'],
  ['sale_out_of_period', 'saleOutOfPeriod'],
  ['sale_cancelled', 'saleCancelled'],
  ['sale_patient_mismatch', 'saleUnavailable'],
  ['sale_service_mismatch', 'saleUnavailable'],
  ['sale_charge_mismatch', 'saleUnavailable'],
  ['invalid_professional', 'invalidProfessional'],
  ['professional_not_in_service', 'professionalNotInService'],
  ['price_not_allowed', 'priceNotAllowed'],
  ['price_note_required', 'priceNoteRequired'],
  ['courtesy_not_allowed', 'courtesyNotAllowed'],
  ['invalid_sales_owner', 'invalidOwner'],
  ['status_via_record', 'statusViaRecord'],
  ['status_reason_required', 'reasonRequired'],
  ['status_reason_invalid', 'reasonInvalid'],
  ['charge_already_paid', 'chargeAlreadyPaid'],
  ['single_not_sold', 'singleNotSold'],
  ['appointment_changed', 'appointmentChanged'],
  ['patient_not_visible', 'patientNotVisible'],
  ['patient_archived', 'patientArchived'],
  ['appointment_not_found', 'appointmentNotFound'],
  ['sale_not_found', 'saleUnavailable'],
]

function dbKey(error: DbError, orgId: string): string {
  for (const [needle, key] of DB_ERRORS) if (error.message.includes(needle)) return key
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return 'invalidReference'
  logError(new Error(`agenda: ${error.code ?? ''} ${error.message}`), { route: 'agenda', orgId })
  return 'generic'
}

const refuse = (error: string | null, extra: Partial<AppointmentState> = {}): AppointmentState => ({
  ok: false,
  error,
  fieldErrors: {},
  issues: [],
  ...extra,
})

type Db = NonNullable<Awaited<ReturnType<typeof createAuditedServerClient>>>

/** Preço do avulso (1.32-I): o de tabela, ou outro com a permissão e a justificativa. */
async function decidePrice(
  client: Db,
  orgId: string,
  input: { serviceId: string; sent: number | null; note: string | null },
): Promise<
  | { ok: true; value: { price_cents: number; price_note: string | null } }
  | { ok: false; refusal: AppointmentState }
> {
  const table = await readTablePrice(client, orgId, input.serviceId)
  if (!table.ok) return { ok: false, refusal: refuse(dbKey(table.error, orgId)) }
  const canOverride =
    input.sent !== null && input.sent !== table.cents
      ? (await checkPermission('agenda.price_override')).allowed
      : false
  const decided = priceDecision({
    table: table.cents,
    sent: input.sent,
    canOverride,
    note: input.note,
  })
  if (decided.ok) {
    return { ok: true, value: { price_cents: decided.priceCents, price_note: decided.note } }
  }
  const field = decided.error === 'priceNoteRequired' ? 'price_note' : 'price'
  return { ok: false, refusal: refuse('review', { fieldErrors: { [field]: decided.error } }) }
}

const SAVED: AppointmentState = { ok: true, error: null, fieldErrors: {}, issues: [] }

type AgendaPermission =
  'agenda.create' | 'agenda.view' | 'agenda.edit' | 'agenda.delete' | 'agenda.change_status'

/** Clínica ativa (o id da tela só é comparado) e permissão. */
async function allowed({ org, refusal }: OrgForWrite, permission: AgendaPermission) {
  if (!org) return { refusal }
  if (!(await checkPermission(permission)).allowed) return { refusal: 'forbidden' as const }
  return { refusal: null, org }
}

type ChargeRow = {
  sale_id: string
  kind: 'package' | 'plan'
  quantity: number
  remaining: number
  unscheduled: number
  valid_until: string | null
  period_end: string | null
  sold_on: string
  sales_owner_user_id: string | null
}

/** Agenda o atendimento com a cobrança escolhida. Com avisos no horário, devolve-os sem gravar. */
export async function createAppointment(
  renderedOrgId: string,
  _previous: AppointmentState,
  formData: FormData,
): Promise<AppointmentState> {
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.create')
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org } = ctx
  const client = await createAuditedServerClient()
  if (!client) return refuse('forbidden')

  // Os campos o readAppointmentForm valida (zod); aqui, que o envio é mesmo um formulário.
  if (!z.instanceof(FormData).safeParse(formData).success) return refuse('review')
  const form = readAppointmentForm(formData, org.locale)
  if (!form.ok) return refuse('review', { fieldErrors: form.fieldErrors })
  const input = form.value
  let startsAt: Date
  try {
    startsAt = toUtc(input.date, input.time, org.timezone)
  } catch {
    return refuse('review', { fieldErrors: { time: 'invalidLocalTime' } })
  }

  // Cortesia só com "Marcar atendimento como cortesia" (1.32); o banco confere de novo.
  if (
    input.chargeKind === 'courtesy' &&
    courtesyRefused({
      wanted: true,
      recorded: false,
      canCourtesy: (await checkPermission('agenda.courtesy')).allowed,
    })
  ) {
    return refuse('review', { fieldErrors: { charge: 'courtesyNotAllowed' } })
  }

  // Pedido que já gravou (clique repetido): não avisa do próprio atendimento nem grava outro.
  const previous = await client
    .from('appointments')
    .select('id')
    .eq('organization_id', org.id)
    .eq('client_request_id', input.clientRequestId)
    .maybeSingle()
  if (previous.error) return refuse(dbKey(previous.error, org.id))
  if (previous.data) return SAVED

  if (!input.confirmIssues) {
    const loaded = await loadSlotContext(client, org, {
      serviceId: input.serviceId,
      professionalIds: [input.professionalId],
      starts: [startsAt],
    })
    if (!loaded.ok) {
      return refuse(loaded.error ? dbKey(loaded.error, org.id) : 'invalidReference')
    }
    const issues = slotIssues(
      {
        startsAt,
        durationMin: input.durationMin,
        professionalId: input.professionalId,
        serviceId: input.serviceId,
      },
      loaded.context,
    )
    if (issues.length > 0) return refuse(null, { issues })
  }

  let salesOwner = input.salesOwnerId
  if (input.saleId) {
    const { data, error } = await client.rpc('charge_options', {
      p_org: org.id,
      p_patient_id: input.patientId,
      p_service_id: input.serviceId,
      p_day: input.date,
    })
    if (error) return refuse(dbKey(error, org.id))
    const sale = (data as ChargeRow[]).find(
      (row) => row.sale_id === input.saleId && row.kind === input.chargeKind,
    )
    if (!sale) return refuse('saleUnavailable')
    // Atendimento de pacote leva o responsável da venda, como os marcados na própria venda.
    salesOwner = sale.sales_owner_user_id
  }

  // Avulso: o preço é o de tabela; diferente só com a permissão e a justificativa (1.32-I).
  let price: { price_cents: number | null; price_note: string | null } = {
    price_cents: null,
    price_note: null,
  }
  if (input.chargeKind === 'single') {
    const decided = await decidePrice(client, org.id, {
      serviceId: input.serviceId,
      sent: input.priceCents,
      note: input.priceNote,
    })
    if (!decided.ok) return decided.refusal
    price = decided.value
  }

  const { error } = await client.rpc('create_appointment', {
    p_org: org.id,
    p_appointment: {
      client_request_id: input.clientRequestId,
      patient_id: input.patientId,
      service_id: input.serviceId,
      room_id: input.roomId,
      professional_user_id: input.professionalId,
      starts_at: startsAt.toISOString(),
      duration_min: input.durationMin,
      status: input.initialStatus,
      status_reason_id: input.statusReasonId,
      status_reason: input.statusNote,
      charge_kind: input.chargeKind,
      ...price,
      sale_id: input.saleId,
      sales_owner_user_id: salesOwner,
      notes: input.notes,
    },
  })
  if (error) {
    // Pedido já gravado que quem cria não consegue ler de volta.
    if (error.code === '23505' && error.message.includes('appointments_client_request_unique')) {
      return SAVED
    }
    return refuse(dbKey(error, org.id))
  }

  revalidateAppointments()
  return SAVED
}

function revalidateAppointments() {
  revalidatePath('/agenda')
  revalidatePath('/pacientes')
  revalidatePath('/vendas')
  revalidatePath('/financeiro/lancamentos')
}

export type ChargeChoice = ChargeOption & {
  /** A venda tem responsável (quem recebe a comissão de venda). */
  hasOwner: boolean
}

/** As vendas do paciente que podem cobrir o atendimento do serviço no dia. Só lê. */
export async function getChargeOptions(
  renderedOrgId: string,
  input: { patientId: string; serviceId: string; date: string },
): Promise<{ ok: boolean; error: string | null; options: ChargeChoice[] }> {
  const none = (error: string) => ({ ok: false, error, options: [] })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.create')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const parsed = z
    .object({ patientId: z.uuid(), serviceId: z.uuid(), date: z.string().refine(isCivilDay) })
    .safeParse(input)
  if (!parsed.success) return none('invalidValue')
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('charge_options', {
    p_org: ctx.org.id,
    p_patient_id: parsed.data.patientId,
    p_service_id: parsed.data.serviceId,
    p_day: parsed.data.date,
  })
  if (error) return none(dbKey(error, ctx.org.id))
  return {
    ok: true,
    error: null,
    options: (data as ChargeRow[]).map((row) => ({
      saleId: row.sale_id,
      kind: row.kind,
      quantity: row.quantity,
      remaining: row.remaining,
      unscheduled: row.unscheduled,
      validUntil: row.valid_until,
      periodEnd: row.period_end,
      soldOn: row.sold_on,
      hasOwner: row.sales_owner_user_id !== null,
    })),
  }
}

export type RoomUse = { roomId: string; used: number; capacity: number | null }

/** Quantos atendimentos há em cada sala no horário escolhido. Só lê. */
export async function getRoomOccupancy(
  renderedOrgId: string,
  input: { date: string; time: string; durationMin: number },
): Promise<{ ok: boolean; error: string | null; rooms: RoomUse[] }> {
  const none = (error: string) => ({ ok: false, error, rooms: [] })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.view')
  if (ctx.refusal !== null) return none(ctx.refusal)
  const parsed = z
    .object({
      date: z.string(),
      time: z.string(),
      durationMin: z.number().int().min(DURATION_MIN).max(DURATION_MAX),
    })
    .safeParse(input)
  if (!parsed.success) return none('invalidValue')
  const duration = parsed.data.durationMin
  let starts: Date
  try {
    starts = toUtc(parsed.data.date, parsed.data.time, ctx.org.timezone)
  } catch {
    return none('invalidValue')
  }
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('room_occupancy', {
    p_org: ctx.org.id,
    p_starts: starts.toISOString(),
    p_ends: new Date(starts.getTime() + duration * 60_000).toISOString(),
  })
  if (error) return none(dbKey(error, ctx.org.id))
  return {
    ok: true,
    error: null,
    rooms: (data as { room_id: string; used: number; capacity: number | null }[]).map((r) => ({
      roomId: r.room_id,
      used: r.used,
      capacity: r.capacity,
    })),
  }
}

// ---------------------------------------------------------------------------
// Painel do atendimento (doc 12 §29b)
// ---------------------------------------------------------------------------

export type PanelResult = { ok: boolean; error: string | null }

const done = (): PanelResult => {
  revalidateAppointments()
  return { ok: true, error: null }
}
const no = (error: string): PanelResult => ({ ok: false, error })

// Instante como o banco o devolve; vai de volta na consulta sem conversão (microssegundos).
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/

/** Clínica, permissão, atendimento e o cliente que grava (com o contexto de auditoria). */
async function writing(write: OrgForWrite, permission: AgendaPermission, validId: boolean) {
  const ctx = await allowed(write, permission)
  if (ctx.refusal !== null) return { refusal: ctx.refusal }
  if (!validId) return { refusal: 'appointmentNotFound' as const }
  const client = await createAuditedServerClient()
  if (!client) return { refusal: 'forbidden' as const }
  return { refusal: null, org: ctx.org, client }
}

/** O que o painel mostra. Só lê. */
export async function getAppointmentDetail(
  renderedOrgId: string,
  appointmentId: string,
): Promise<{ ok: boolean; error: string | null; detail: AppointmentDetail | null }> {
  const none = (error: string) => ({ ok: false, error, detail: null })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.view')
  if (ctx.refusal !== null) return none(ctx.refusal)
  if (!z.uuid().safeParse(appointmentId).success) return none('appointmentNotFound')
  const client = await createSupabaseServerClient()
  const user = await getSessionUser()
  if (!client || !user) return none('forbidden')
  try {
    const [grants, t] = await Promise.all([getMyPermissions(), getTranslations('agenda.unknown')])
    const detail = await loadAppointmentDetail(client, ctx.org, user.id, grants, appointmentId, {
      patient: t('patient'),
      professional: t('professional'),
      service: t('service'),
    })
    return detail ? { ok: true, error: null, detail } : none('appointmentNotFound')
  } catch (error) {
    logError(error, { route: 'getAppointmentDetail', orgId: ctx.org.id })
    return none('generic')
  }
}

/**
 * Agendado, Realizado, Desmarcado ou Falta. Desmarcado e Falta levam o motivo (e a observação
 * opcional). O nível, o alcance e a validade do motivo são do banco.
 */
export async function setAppointmentStatus(
  renderedOrgId: string,
  appointmentId: string,
  status: string,
  reason?: { reasonId: string; note: string },
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.change_status',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!(APPOINTMENT_STATUSES as readonly string[]).includes(status)) return no('invalidValue')
  let reasonId: string | null = null
  let note: string | null = null
  if (needsReason(status)) {
    if (!reason?.reasonId) return no('reasonRequired')
    if (!z.uuid().safeParse(reason.reasonId).success) return no('reasonInvalid')
    const cleaned = cleanNote(String(reason.note ?? ''))
    if (cleaned === undefined) return no('invalidValue')
    reasonId = reason.reasonId
    note = cleaned
  }
  const { error } = await ctx.client.rpc('set_appointment_status', {
    p_org: ctx.org.id,
    p_id: appointmentId,
    p_status: status,
    p_reason_id: reasonId,
    p_note: note,
  })
  return error ? no(dbKey(error, ctx.org.id)) : done()
}

type Current = {
  service_id: string
  professional_user_id: string
  starts_at: string
  duration_min: number
  status: string
  charge_kind: string
  sale_id: string | null
  updated_at: string
}

/**
 * Edita o atendimento (o paciente está travado). Trocar serviço ou cobrança atualiza o lançamento
 * pendente (no banco). Só grava se o atendimento é o que a tela viu.
 */
export async function updateAppointment(
  renderedOrgId: string,
  appointmentId: string,
  _previous: AppointmentState,
  formData: FormData,
): Promise<AppointmentState> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return refuse(ctx.refusal)
  const { org, client } = ctx
  const form = readAppointmentEditForm(formData, org.locale)
  if (!form.ok) return refuse('review', { fieldErrors: form.fieldErrors })
  const input = form.value
  if (!INSTANT.test(input.seenUpdatedAt)) return refuse('appointmentChanged')

  const found = await client
    .from('appointments')
    .select(
      'service_id, professional_user_id, starts_at, duration_min, status, charge_kind, sale_id, updated_at',
    )
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) return refuse(dbKey(found.error, org.id))
  const current = found.data as Current | null
  if (!current) return refuse('appointmentNotFound')
  if (current.updated_at !== input.seenUpdatedAt) return refuse('appointmentChanged')

  const sameService = input.serviceId === current.service_id
  let charge: {
    charge_kind: string
    price_cents?: number | null
    sale_id: string | null
    price_note?: string | null
  }
  if (input.charge === 'keep') {
    // Continua na venda, ou continua "a definir" (1.10c).
    if ((!current.sale_id && current.charge_kind !== 'pending') || !sameService) {
      return refuse('review', { fieldErrors: { charge: 'pickCharge' } })
    }
    charge = { charge_kind: current.charge_kind, price_cents: null, sale_id: current.sale_id }
  } else if (input.charge === 'courtesy') {
    // Passar para Cortesia exige a permissão (1.32); a cortesia já gravada continua.
    const recorded = current.charge_kind === 'courtesy'
    if (
      !recorded &&
      courtesyRefused({
        wanted: true,
        recorded,
        canCourtesy: (await checkPermission('agenda.courtesy')).allowed,
      })
    ) {
      return refuse('review', { fieldErrors: { charge: 'courtesyNotAllowed' } })
    }
    charge = { charge_kind: 'courtesy', price_cents: null, sale_id: null }
  } else if (input.charge === 'pending') {
    charge = { charge_kind: 'pending', price_cents: null, sale_id: null }
  } else {
    // Campo vazio no mesmo avulso (mesmo serviço e profissional): o preço gravado fica (um preço
    // já justificado não some ao mudar só a hora). Senão vale o de tabela; diferente dele, só
    // com a permissão e a justificativa (1.32-I). O preço não é lido nem regravado (as colunas
    // não são legíveis pela API, 1.32c): fora do update, o banco mantém o gravado; avulso
    // sempre tem preço (check do banco: single = price_cents não nulo).
    const keeps =
      input.priceCents === null &&
      sameService &&
      input.professionalId === current.professional_user_id &&
      current.charge_kind === 'single'
    if (keeps) {
      charge = { charge_kind: 'single', sale_id: null }
    } else {
      const decided = await decidePrice(client, org.id, {
        serviceId: input.serviceId,
        sent: input.priceCents,
        note: input.priceNote,
      })
      if (!decided.ok) return decided.refusal
      charge = { charge_kind: 'single', sale_id: null, ...decided.value }
    }
  }

  // Trocar para Falta ou Desmarcado pede o motivo; sem trocar, o que está gravado fica.
  const statusChanged = input.status !== current.status
  if (statusChanged && needsReason(input.status) && !input.statusReasonId) {
    return refuse('review', { fieldErrors: { reason: 'pickReason' } })
  }

  // Dia e hora iguais: fica o mesmo instante (na hora repetida do horário de verão, recalcular
  // poderia mover o atendimento sem ninguém pedir).
  const local = localParts(new Date(current.starts_at), org.timezone)
  const moved = input.date !== local.day || input.time !== clockTime(local.minutes)
  let startsAt = current.starts_at
  if (moved) {
    try {
      startsAt = toUtc(input.date, input.time, org.timezone).toISOString()
    } catch {
      return refuse('review', { fieldErrors: { time: 'invalidLocalTime' } })
    }
  }

  const slotChanged =
    moved ||
    !sameService ||
    input.durationMin !== current.duration_min ||
    input.professionalId !== current.professional_user_id
  if (slotChanged && input.status !== 'cancelled' && !input.confirmIssues) {
    const loaded = await loadSlotContext(client, org, {
      serviceId: input.serviceId,
      professionalIds: [input.professionalId],
      starts: [new Date(startsAt)],
      excludeAppointmentId: appointmentId,
    })
    if (!loaded.ok) {
      return refuse(loaded.error ? dbKey(loaded.error, org.id) : 'invalidReference')
    }
    const issues = slotIssues(
      {
        startsAt: new Date(startsAt),
        durationMin: input.durationMin,
        professionalId: input.professionalId,
        serviceId: input.serviceId,
      },
      loaded.context,
    )
    if (issues.length > 0) return refuse(null, { issues })
  }

  const { data, error } = await client
    .from('appointments')
    .update({
      service_id: input.serviceId,
      room_id: input.roomId,
      professional_user_id: input.professionalId,
      starts_at: startsAt,
      duration_min: input.durationMin,
      ...charge,
      sales_owner_user_id: input.salesOwnerId,
      notes: input.notes,
      ...(statusChanged
        ? {
            status: input.status,
            status_reason_id: input.statusReasonId,
            status_reason: input.statusNote,
          }
        : {}),
    })
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .eq('updated_at', input.seenUpdatedAt)
    .select('id')
  if (error) return refuse(dbKey(error, org.id))
  if (data?.length !== 1) return refuse('appointmentChanged')
  revalidateAppointments()
  return SAVED
}

export type MoveInput = MoveTarget & {
  /** O updated_at que a grade mostrava. */
  seenUpdatedAt: string
  confirmIssues: boolean
}

export type MoveResult = { ok: boolean; error: string | null; issues: SlotIssue[] }

const moveSchema = z.object({
  date: z.string().refine(isCivilDay),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  professionalId: z.uuid().nullable(),
  roomId: z.uuid().nullable(),
  seenUpdatedAt: z.string().regex(INSTANT),
  confirmIssues: z.boolean(),
})

/**
 * Remarcar arrastando ou pelo teclado: muda só o início, o profissional ou a sala. A cobrança não
 * é tocada, com uma exceção (1.32-F): avulso que troca de profissional passa ao preço de tabela do
 * novo profissional, sem justificativa (arrastar não é alterar preço). Mesmas travas da edição:
 * updated_at que a tela viu, avisos do horário e o banco.
 */
export async function moveAppointment(
  renderedOrgId: string,
  appointmentId: string,
  target: MoveInput,
): Promise<MoveResult> {
  const stop = (error: string | null, issues: SlotIssue[] = []): MoveResult => ({
    ok: false,
    error,
    issues,
  })
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return stop(ctx.refusal)
  const { org, client } = ctx
  const parsed = moveSchema.safeParse(target)
  if (!parsed.success) return stop('invalidValue')
  const input = parsed.data

  const found = await client
    .from('appointments')
    .select(
      'service_id, professional_user_id, room_id, starts_at, duration_min, status, charge_kind, updated_at',
    )
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (found.error) return stop(dbKey(found.error, org.id))
  const current = found.data as (Current & { room_id: string | null }) | null
  if (!current) return stop('appointmentNotFound')
  if (current.updated_at !== input.seenUpdatedAt) return stop('appointmentChanged')

  const local = localParts(new Date(current.starts_at), org.timezone)
  const moved = input.date !== local.day || input.time !== clockTime(local.minutes)
  let startsAt = new Date(current.starts_at)
  if (moved) {
    try {
      startsAt = toUtc(input.date, input.time, org.timezone)
    } catch {
      return stop('invalidLocalTime')
    }
  }
  const professionalId = input.professionalId ?? current.professional_user_id
  const swapped = professionalId !== current.professional_user_id
  let price: { price_cents: number; price_note: null } | null = null
  if (swapped && current.charge_kind === 'single') {
    const table = await readTablePrice(client, org.id, current.service_id)
    if (!table.ok) return stop(dbKey(table.error, org.id))
    if (table.cents === null || table.cents <= 0) return stop('invalidPrice')
    price = { price_cents: table.cents, price_note: null }
  }
  const changes = {
    ...(moved ? { starts_at: startsAt.toISOString() } : {}),
    ...(swapped ? { professional_user_id: professionalId, ...price } : {}),
    ...(input.roomId && input.roomId !== current.room_id ? { room_id: input.roomId } : {}),
  }
  if (Object.keys(changes).length === 0) return { ok: true, error: null, issues: [] }

  if ((moved || swapped) && current.status !== 'cancelled' && !input.confirmIssues) {
    const loaded = await loadSlotContext(client, org, {
      serviceId: current.service_id,
      professionalIds: [professionalId],
      starts: [startsAt],
      excludeAppointmentId: appointmentId,
    })
    if (!loaded.ok) {
      return stop(loaded.error ? dbKey(loaded.error, org.id) : 'invalidReference')
    }
    const issues = slotIssues(
      {
        startsAt,
        durationMin: current.duration_min,
        professionalId,
        serviceId: current.service_id,
      },
      loaded.context,
    )
    if (issues.length > 0) return stop(null, issues)
  }

  const { data, error } = await client
    .from('appointments')
    .update(changes)
    .eq('id', appointmentId)
    .eq('organization_id', org.id)
    .eq('updated_at', input.seenUpdatedAt)
    .select('id')
  if (error) return stop(dbKey(error, org.id))
  if (data?.length !== 1) return stop('appointmentChanged')
  revalidateAppointments()
  return { ok: true, error: null, issues: [] }
}

/** "Atribuir responsável pela venda": quem recebe a comissão de venda. */
export async function setAppointmentSalesOwner(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
  ownerId: string | null,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!z.uuid().nullable().safeParse(ownerId).success) return no('invalidOwner')
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const { data, error } = await ctx.client
    .from('appointments')
    .update({ sales_owner_user_id: ownerId })
    .eq('id', appointmentId)
    .eq('organization_id', ctx.org.id)
    .eq('updated_at', seenUpdatedAt)
    .select('id')
  if (error) return no(dbKey(error, ctx.org.id))
  return data?.length === 1 ? done() : no('appointmentChanged')
}

/** Exclui o atendimento e o lançamento pendente dele. Com a cobrança paga o banco recusa. */
export async function deleteAppointment(
  renderedOrgId: string,
  appointmentId: string,
  seenUpdatedAt: string,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.delete',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const { data, error } = await ctx.client
    .from('appointments')
    .delete()
    .eq('id', appointmentId)
    .eq('organization_id', ctx.org.id)
    .eq('updated_at', seenUpdatedAt)
    .select('id')
  if (error) return no(dbKey(error, ctx.org.id))
  return data?.length === 1 ? done() : no('appointmentChanged')
}

export type PackageOption = ChargeOption & {
  paymentMode: 'upfront' | 'installments' | 'per_session'
  /** Valor da sessão; nulo para quem não vê o financeiro. */
  unitPriceCents: number | null
}

/** As vendas do paciente que podem receber este atendimento. Só lê. */
export async function getAppointmentSaleOptions(
  renderedOrgId: string,
  appointmentId: string,
): Promise<{ ok: boolean; error: string | null; options: PackageOption[] }> {
  const none = (error: string) => ({ ok: false, error, options: [] })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.edit')
  if (ctx.refusal !== null) return none(ctx.refusal)
  if (!z.uuid().safeParse(appointmentId).success) return none('appointmentNotFound')
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('appointment_sale_options', {
    p_org: ctx.org.id,
    p_appointment_id: appointmentId,
  })
  if (error) return none(dbKey(error, ctx.org.id))
  return {
    ok: true,
    error: null,
    options: (
      data as (Omit<ChargeRow, 'sales_owner_user_id'> & {
        payment_mode: PackageOption['paymentMode']
        unit_price_cents: number | null
      })[]
    ).map((row) => ({
      saleId: row.sale_id,
      kind: row.kind,
      quantity: row.quantity,
      remaining: row.remaining,
      unscheduled: row.unscheduled,
      validUntil: row.valid_until,
      periodEnd: row.period_end,
      soldOn: row.sold_on,
      paymentMode: row.payment_mode,
      unitPriceCents: row.unit_price_cents,
    })),
  }
}

/** "Usar neste pacote": o atendimento passa a contar na venda escolhida. */
export async function moveAppointmentToSale(
  renderedOrgId: string,
  appointmentId: string,
  saleId: string,
  seenUpdatedAt: string,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!z.uuid().safeParse(saleId).success) return no('saleUnavailable')
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const { error } = await ctx.client.rpc('move_appointment_to_sale', {
    p_org: ctx.org.id,
    p_appointment_id: appointmentId,
    p_sale_id: saleId,
    p_seen_updated_at: seenUpdatedAt,
  })
  return error ? no(dbKey(error, ctx.org.id)) : done()
}
