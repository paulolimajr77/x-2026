// 1.36-i: "Trocar motivo" no painel do atendimento em Falta ou Desmarcado. A ação usa a clínica
// ativa, exige agenda.edit e grava pela função do banco change_appointment_status_reason (que só
// troca o motivo e a observação). 1.36-a: "Cobrança a definir" em serviço que vende avulso é
// recusada pelo banco (pending_requires_package_only) e a tela mostra o porquê.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as agendaEdit from '@/lib/agenda/edit-actions'
import * as agenda from '@/lib/agenda/panel-actions'
import { INITIAL_APPOINTMENT_STATE } from '@/lib/agenda/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER_ORG = 'a0000000-0000-4000-8000-00000000000a'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const REASON = 'e0000000-0000-4000-8000-00000000000e'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  grants: new Set<string>(),
  rows: {} as Record<string, Record<string, unknown>[]>,
  writeError: null as null | { message: string; code?: string },
  audited: 0,
}))

vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    name: 'Clínica B',
    country: 'PT',
    currency: 'EUR',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({
  checkPermission: async (key: string) => ({ allowed: db.grants.has(key), scope: 'team' }),
  getMyPermissions: async () => new Map(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => {
  const from = (table: string) => {
    let op = 'select'
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        resolve(
          op === 'select'
            ? { data: db.rows[table] ?? [], error: null }
            : { data: db.writeError ? null : [{ id: ID }], error: db.writeError },
        ),
      maybeSingle: async () => ({ data: (db.rows[table] ?? [])[0] ?? null, error: null }),
      select: () => chain,
      update: () => {
        op = 'update'
        return chain
      },
    }
    for (const name of ['eq', 'neq', 'in', 'gte', 'gt', 'lt', 'limit', 'order', 'is', 'range'])
      chain[name] = () => chain
    return chain
  }
  const client = { rpc: db.rpc, from }
  return {
    createAuditedServerClient: async () => {
      db.audited += 1
      return client
    },
    createSupabaseServerClient: async () => client,
    getSessionUser: async () => ({ id: 'c0000000-0000-4000-8000-00000000000c' }),
  }
})

type ChangeInput = { appointmentId: string; reasonId: string; note: string }
// A ação ainda não existe antes do código: chamada pelo módulo, para o teste cair pelo comportamento.
const change = (org: string, input: ChangeInput) =>
  (
    agenda as unknown as {
      changeAppointmentStatusReason: (
        o: string,
        i: ChangeInput,
      ) => Promise<{ ok: boolean; error: string | null }>
    }
  ).changeAppointmentStatusReason(org, input)

const known = (key: string) => {
  for (const messages of [ptBR, ptPT]) {
    expect(messages.agenda.schedule.errors).toHaveProperty(key)
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  db.grants = new Set(['agenda.view', 'agenda.edit'])
  db.rows = {}
  db.writeError = null
  db.audited = 0
  db.rpc.mockImplementation(async () => ({ data: null, error: null }))
})

describe('changeAppointmentStatusReason (1.36-i)', () => {
  it('grava pela função do banco, na clínica ativa, com a observação aparada', async () => {
    expect(
      await change(ORG, { appointmentId: ID, reasonId: REASON, note: '  avisou depois  ' }),
    ).toEqual({ ok: true, error: null })
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('change_appointment_status_reason', {
      p_org: ORG,
      p_appointment: ID,
      p_reason: REASON,
      p_note: 'avisou depois',
    })
  })

  it('observação vazia vai nula', async () => {
    await change(ORG, { appointmentId: ID, reasonId: REASON, note: '   ' })
    expect(db.rpc).toHaveBeenCalledWith(
      'change_appointment_status_reason',
      expect.objectContaining({ p_note: null }),
    )
  })

  it('tela de outra clínica: recusa antes de abrir o banco', async () => {
    const result = await change(OTHER_ORG, { appointmentId: ID, reasonId: REASON, note: '' })
    expect(result.error).toBe('clinicChanged')
    expect(db.audited).toBe(0)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('sem agenda.edit: recusa sem chamar o banco', async () => {
    db.grants = new Set(['agenda.view', 'agenda.change_status'])
    const result = await change(ORG, { appointmentId: ID, reasonId: REASON, note: '' })
    expect(result.error).toBe('forbidden')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('sem motivo ou com motivo malformado não chega ao banco', async () => {
    expect((await change(ORG, { appointmentId: ID, reasonId: '', note: '' })).error).toBe(
      'reasonRequired',
    )
    expect((await change(ORG, { appointmentId: ID, reasonId: 'x', note: '' })).error).toBe(
      'reasonInvalid',
    )
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('atendimento malformado: não achado, sem chamar o banco', async () => {
    const result = await change(ORG, { appointmentId: 'x', reasonId: REASON, note: '' })
    expect(result.error).toBe('appointmentNotFound')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('observação com mais de 200 caracteres é recusada', async () => {
    const result = await change(ORG, { appointmentId: ID, reasonId: REASON, note: 'x'.repeat(201) })
    expect(result.error).toBe('invalidValue')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['forbidden', '42501', 'forbidden'],
    // Atendimento de outra clínica ou que não existe: o banco diz não achado, sem vazar.
    ['not_found', 'P0002', 'appointmentNotFound'],
    ['status_reason_invalid', '23514', 'reasonInvalid'],
  ])('erro do banco %s (%s) vira %s', async (message, code, key) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } })
    const result = await change(ORG, { appointmentId: ID, reasonId: REASON, note: '' })
    expect(result).toEqual({ ok: false, error: key })
    known(key)
  })

  it('situação que não é Falta nem Desmarcado (invalid_status) vira texto próprio, não genérico', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'invalid_status', code: '22023' } })
    const result = await change(ORG, { appointmentId: ID, reasonId: REASON, note: '' })
    expect(result.ok).toBe(false)
    expect(result.error).not.toBe('generic')
    known(result.error as string)
  })
})

describe('"Cobrança a definir" só em serviço sem venda avulsa (1.36-a)', () => {
  const edit = () => {
    const data = new FormData()
    const values: Record<string, string> = {
      updated_at: SEEN,
      service_id: ID,
      charge: 'pending',
      price: '',
      professional_id: ID,
      date: '2027-03-15',
      time: '10:00',
      duration_min: '60',
      room_id: '',
      status: 'scheduled',
      notes: '',
      sales_owner_id: '',
      confirm_issues: '',
    }
    for (const [name, value] of Object.entries(values)) data.set(name, value)
    return agendaEdit.updateAppointment(ORG, ID, INITIAL_APPOINTMENT_STATE, data)
  }

  it('recusa do banco pending_requires_package_only vira pendingRequiresPackageOnly', async () => {
    db.rows.appointments = [
      {
        service_id: ID,
        professional_user_id: ID,
        starts_at: '2027-03-15T10:00:00+00:00',
        duration_min: 60,
        status: 'scheduled',
        charge_kind: 'single',
        sale_id: null,
        updated_at: SEEN,
      },
    ]
    db.writeError = { message: 'pending_requires_package_only', code: '23514' }
    expect((await edit()).error).toBe('pendingRequiresPackageOnly')
    known('pendingRequiresPackageOnly')
  })
})

describe('hora nova dentro do prazo sem remarcação possível (1.34)', () => {
  // O banco recusa a hora direta; só Agendado sem trocar a situação tem a pergunta "Quem pediu?".
  const refused = (status: string) => {
    db.grants.add('agenda.change_status')
    db.rows.appointments = [
      {
        service_id: ID,
        professional_user_id: ID,
        room_id: null,
        starts_at: '2027-03-15T10:00:00+00:00',
        duration_min: 60,
        status,
        charge_kind: 'courtesy',
        sale_id: null,
        updated_at: SEEN,
      },
    ]
    db.rows.services = [{ duration_min: 60, is_group_class: false }]
    db.writeError = { message: 'late_reschedule_needs_choice', code: '23514' }
  }
  const edit = (status: string) => {
    const data = new FormData()
    const values: Record<string, string> = {
      updated_at: SEEN,
      service_id: ID,
      charge: 'courtesy',
      price: '',
      professional_id: ID,
      date: '2027-03-16',
      time: '10:00',
      duration_min: '60',
      room_id: '',
      status,
      status_reason_id: REASON,
      requested_by: status === 'cancelled' ? 'patient' : '',
      notes: '',
      sales_owner_id: '',
      confirm_issues: '1',
    }
    for (const [name, value] of Object.entries(values)) data.set(name, value)
    return agendaEdit.updateAppointment(ORG, ID, INITIAL_APPOINTMENT_STATE, data)
  }
  const move = () =>
    agendaEdit.moveAppointment(ORG, ID, {
      date: '2027-03-16',
      time: '10:00',
      professionalId: null,
      roomId: null,
      seenUpdatedAt: SEEN,
      confirmIssues: true,
    })

  it.each([
    ['scheduled', 'done'],
    ['scheduled', 'cancelled'],
    ['done', 'done'],
    ['cancelled', 'scheduled'],
  ])('editar de %s para %s com hora nova: erro próprio, sem a pergunta', async (from, to) => {
    refused(from)
    expect((await edit(to)).error).toBe('lateRescheduleWithStatus')
    known('lateRescheduleWithStatus')
  })

  it.each(['cancelled', 'no_show'])('arrastar marcação %s: erro próprio', async (status) => {
    refused(status)
    expect((await move()).error).toBe('lateRescheduleWithStatus')
  })

  it('arrastar marcação done: recusada antes (1.44)', async () => {
    refused('done')
    expect((await move()).error).toBe('doneNotMovable')
  })

  it('Agendado sem trocar a situação continua abrindo "Quem pediu?"', async () => {
    refused('scheduled')
    expect((await edit('scheduled')).error).toBe('lateRescheduleNeedsChoice')
    expect((await move()).error).toBe('lateRescheduleNeedsChoice')
  })
})
