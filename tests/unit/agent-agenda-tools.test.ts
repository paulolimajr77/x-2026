// 2.11b-A PR B: horários livres, identificação por nome + nascimento e as leituras do paciente.
// A clínica vem do job; id de pessoa não sobe ao modelo; falha do banco é recusa, nunca lista vazia.
import { describe, expect, it } from 'vitest'
import type { AgentService, PatientAppointments } from '@/lib/agent/turn/contract'
import type { SlotContextRaw } from '@/lib/agenda/slot-context-map'
import { READ_ONLY_TOOLS } from '@/lib/agent/turn/tools'
import { agent, JOB_ID, setup, type Script } from './helpers/agent-turn'

const ANA = '11111111-1111-4111-8111-111111111111'
const RUI = '22222222-2222-4222-8222-222222222222'
const SERVICE: AgentService = {
  id: 'f1',
  name: 'Fisioterapia',
  description: null,
  durationMinutes: 60,
  isGroupClass: false,
  sellsSingle: true,
  singlePriceCents: 6000,
  packs: [],
  plans: [],
  professionals: [
    { id: ANA, name: 'Ana Dias' },
    { id: RUI, name: 'Rui Costa' },
  ],
}
const TURMA: AgentService = {
  ...SERVICE,
  id: 'f2',
  name: 'Pilates em grupo',
  isGroupClass: true,
  professionals: [{ id: ANA, name: 'Ana Dias' }],
}
const week = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: weekday <= 5,
  opens_at: weekday <= 5 ? '09:00' : null,
  closes_at: weekday <= 5 ? '12:00' : null,
}))
const RAW: SlotContextRaw = {
  timezone: 'Europe/Lisbon',
  country: 'PT',
  service: { id: 'f1', isGroupClass: false },
  hours: week,
  holidays: [],
  existing: [],
  blocks: [],
  scheduleUserIds: [],
  ownHours: [],
}

const FIND = ['send_message', 'handoff_to_human', 'list_services', 'find_free_slots']
const PATIENT = [
  'send_message',
  'handoff_to_human',
  'set_subject_patient',
  'my_appointments',
  'package_balance',
  'open_balance',
]

type Over = Parameters<typeof setup>[0]
let last: ReturnType<typeof setup>
async function call(
  tool_ids: string[],
  name: string,
  args: Record<string, unknown>,
  over: Over = {},
) {
  let out: unknown
  const turn = setup({
    services: [SERVICE, TURMA],
    slotContext: RAW,
    ...over,
    context: { agents: [agent('ag-1', { config: { tool_ids } })] },
    scripts: [
      async (use) => {
        out = await use(name, args)
      },
    ],
  })
  last = turn
  await turn.run()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- o formato é o da ferramenta, lido por chave
  return out as Record<string, any>
}

describe('find_free_slots', () => {
  it('só existe se ligada; manda consultar list_services antes e copiar startsAt', async () => {
    const turn = setup({
      services: [SERVICE],
      context: { agents: [agent('ag-1', { config: { tool_ids: FIND } })] },
    })
    await turn.run()
    const text = String(
      (turn.request().tools?.find_free_slots as { description?: string }).description,
    )
    expect(text).toMatch(/CHAME `list_services` ANTES/)
    expect(text).toMatch(/startsAt/)
    expect(text).toMatch(/equipe confirma/)
    const off = setup({ services: [SERVICE] })
    await off.run()
    expect(Object.keys(off.request().tools ?? {})).not.toContain('find_free_slots')
  })

  it('oferece horários da agenda da clínica do job, com o nome de quem atende e sem id', async () => {
    const out = await call(FIND, 'find_free_slots', { serviceId: 'f1', days: 2 })
    expect(out.ok).toBe(true)
    expect(last.deps.slotContext).toHaveBeenCalledWith(
      JOB_ID,
      'f1',
      [ANA, RUI],
      expect.any(Date),
      expect.any(Date),
    )
    expect(out.slots.length).toBeGreaterThan(0)
    expect(out.slots[0]).toMatchObject({ professional: expect.stringMatching(/Ana|Rui/) })
    expect(out.slots[0].startsAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(out.slots[0].label).toMatch(/\d{2}:\d{2}/)
    expect(JSON.stringify(out)).not.toMatch(new RegExp(`${ANA}|${RUI}`))
    // Nada antes de agora + 2 h: o turno roda segunda 10:00, então o primeiro é de terça.
    expect(new Date(out.slots[0].startsAt).getTime()).toBeGreaterThan(
      Date.parse('2026-12-14T12:00:00Z'),
    )
  })

  it('"professionalId" aceita o nome (sem acento ou caixa) ou o id; pessoa que não faz o serviço é recusada', async () => {
    const byName = await call(FIND, 'find_free_slots', {
      serviceId: 'f1',
      professionalId: 'ANA dias',
    })
    expect(last.deps.slotContext).toHaveBeenCalledWith(
      JOB_ID,
      'f1',
      [ANA],
      expect.any(Date),
      expect.any(Date),
    )
    expect(new Set(byName.slots.map((s: { professional: string }) => s.professional))).toEqual(
      new Set(['Ana Dias']),
    )
    await call(FIND, 'find_free_slots', { serviceId: 'f1', professionalId: RUI })
    expect(last.deps.slotContext).toHaveBeenCalledWith(
      JOB_ID,
      'f1',
      [RUI],
      expect.any(Date),
      expect.any(Date),
    )
    const nobody = await call(FIND, 'find_free_slots', { serviceId: 'f1', professionalId: 'Zé' })
    expect(nobody).toMatchObject({ ok: false, error: { code: 'professional_not_found' } })
  })

  it('serviço que não é desta clínica (nem do cadastro, nem da agenda) é recusado', async () => {
    expect(await call(FIND, 'find_free_slots', { serviceId: 'xx' })).toMatchObject({
      ok: false,
      error: { code: 'service_not_found' },
    })
    expect(
      await call(FIND, 'find_free_slots', { serviceId: 'f1' }, { slotContext: null }),
    ).toMatchObject({ ok: false, error: { code: 'service_not_found' } })
  })

  it('falha do banco (agenda ou cadastro) é recusa com orientação, nunca lista vazia nem exceção', async () => {
    for (const over of [{ slotContext: new Error('db') }, { services: new Error('db') }]) {
      const out = await call(FIND, 'find_free_slots', { serviceId: 'f1' }, over)
      expect(out).toMatchObject({ ok: false, error: { code: 'slot_unavailable' } })
      expect(out.slots).toBeUndefined()
      expect(out.error.message).toMatch(/equipe confirma/)
    }
  })

  it('linha da agenda ilegível (data inválida): recusa, nunca oferece horário (na dúvida, ocupa)', async () => {
    const bad = {
      ...RAW,
      blocks: [{ starts_at: 'lixo', ends_at: 'lixo', professional_user_id: ANA }],
    }
    const out = await call(FIND, 'find_free_slots', { serviceId: 'f1' }, { slotContext: bad })
    expect(out).toMatchObject({ ok: false, error: { code: 'slot_unavailable' } })
    expect(out.slots).toBeUndefined()
  })

  it('dia inválido (texto, 30 de fevereiro) é recusado; dia no passado vira hoje', async () => {
    expect(await call(FIND, 'find_free_slots', { serviceId: 'f1', day: 'amanhã' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_day' },
    })
    for (const day of ['2027-02-30', '2026-13-45']) {
      expect(await call(FIND, 'find_free_slots', { serviceId: 'f1', day })).toMatchObject({
        ok: false,
        error: { code: 'invalid_day' },
      })
    }
    const past = await call(FIND, 'find_free_slots', { serviceId: 'f1', day: '2020-01-01' })
    expect(past.ok).toBe(true)
  })

  it('agenda sem horário: manda dizer que a equipe confirma; lista cortada avisa que não é agenda cheia', async () => {
    const empty = await call(
      FIND,
      'find_free_slots',
      { serviceId: 'f1' },
      { slotContext: { ...RAW, hours: [] } },
    )
    expect(empty).toMatchObject({ ok: true, slots: [], total: 0 })
    expect(empty.note).toMatch(/equipe confirma/)
    const cut = await call(FIND, 'find_free_slots', { serviceId: 'f1', days: 10, max: 2 })
    expect(cut.slots).toHaveLength(2)
    expect(cut.sobraram).toBeGreaterThan(0)
    expect(cut.note).toMatch(/cortada/)
  })

  it('turma: só sessões com vaga e a partir de agora + 2 h', async () => {
    const at = (iso: string, capacity: number | null, enrolled: number) => ({
      startsAt: iso,
      professionalId: ANA,
      roomId: null,
      capacity,
      enrolled,
    })
    const out = await call(
      FIND,
      'find_free_slots',
      { serviceId: 'f2', days: 7 },
      {
        groupSessions: [
          at('2026-12-14T11:00:00Z', 8, 0), // antes de agora + 2 h
          at('2026-12-15T10:00:00Z', 8, 8), // lotada
          at('2026-12-16T10:00:00Z', 8, 3),
          at('2026-12-17T10:00:00Z', null, 40),
        ],
      },
    )
    expect(out.groupClass).toBe(true)
    expect(out.slots.map((s: { startsAt: string }) => s.startsAt)).toEqual([
      '2026-12-16T10:00:00Z',
      '2026-12-17T10:00:00Z',
    ])
    expect(out.slots[0]).toMatchObject({ spotsLeft: 5, professional: 'Ana Dias' })
    expect(last.deps.slotContext).not.toHaveBeenCalled()
  })
})

describe('set_subject_patient', () => {
  async function turn(over: Over, script: Script) {
    const t = setup({
      ...over,
      context: { agents: [agent('ag-1', { config: { tool_ids: PATIENT } })] },
      scripts: [script],
    })
    await t.run()
    return t
  }

  it('confere nome + nascimento no banco do job; acertar não conta falha', async () => {
    let out: unknown
    const t = await turn({ subject: ['set'] }, async (use) => {
      out = await use('set_subject_patient', { fullName: ' Maria Silva ', birthDate: '1990-05-10' })
    })
    expect(out).toEqual({ ok: true })
    expect(t.deps.setSubjectPatient).toHaveBeenCalledWith(JOB_ID, 'Maria Silva', '1990-05-10', 0)
  })

  it('falhas do turno são contadas e levadas ao banco; a 3.ª passa a conversa a uma pessoa', async () => {
    const outs: unknown[] = []
    const t = await turn(
      { subject: ['not_matched', 'ambiguous', 'too_many_attempts'] },
      async (use) => {
        for (let i = 0; i < 3; i++) {
          outs.push(
            await use('set_subject_patient', { fullName: 'Maria', birthDate: '1990-05-10' }),
          )
        }
      },
    )
    expect(t.deps.setSubjectPatient.mock.calls.map((c) => c[3])).toEqual([0, 1, 2])
    expect(outs[0]).toMatchObject({ ok: false, error: { code: 'not_matched' } })
    expect(JSON.stringify(outs)).not.toMatch(/cadastro tem|nascimento errado/i)
    expect(t.deps.requestHandoff).toHaveBeenCalledWith(JOB_ID, 'identity_attempts')
    expect(t.finished()).toMatchObject({ status: 'handoff', outcomeCode: 'identity_attempts' })
  })

  it('data inválida ou nome vazio é recusado sem ir ao banco e sem contar como tentativa', async () => {
    const outs: unknown[] = []
    const t = await turn({ subject: ['set'] }, async (use) => {
      outs.push(await use('set_subject_patient', { fullName: 'Maria', birthDate: '1990-13-45' }))
      outs.push(await use('set_subject_patient', { fullName: '  ', birthDate: '1990-05-10' }))
      await use('set_subject_patient', { fullName: 'Maria', birthDate: '1990-05-10' })
    })
    for (const o of outs.slice(0, 2))
      expect(o).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
    expect(outs.length).toBeGreaterThanOrEqual(2)
    expect(t.deps.setSubjectPatient).toHaveBeenCalledTimes(1)
    expect(t.deps.setSubjectPatient.mock.calls[0][3]).toBe(0)
    expect(t.deps.requestHandoff).not.toHaveBeenCalledWith(JOB_ID, 'identity_attempts')
  })

  it('se a passagem a uma pessoa falha na 3.ª tentativa, o turno não fecha como "passou"', async () => {
    const t = setup({
      subject: ['too_many_attempts'],
      context: { agents: [agent('ag-1', { config: { tool_ids: PATIENT } })] },
      scripts: [
        async (use) => {
          await use('set_subject_patient', { fullName: 'Maria', birthDate: '1990-05-10' })
        },
      ],
    })
    t.deps.requestHandoff.mockImplementation(async (_job, reason) => {
      if (reason === 'identity_attempts') throw new Error('db')
    })
    await t.run()
    expect(t.finished()?.outcomeCode).not.toBe('identity_attempts')
  })

  it('falha do banco é recusa (não conta tentativa nem derruba o turno)', async () => {
    let out: unknown
    const t = setup({
      context: { agents: [agent('ag-1', { config: { tool_ids: PATIENT } })] },
      scripts: [
        async (use) =>
          (out = await use('set_subject_patient', { fullName: 'M', birthDate: '1990-05-10' })),
      ],
    })
    t.deps.setSubjectPatient.mockRejectedValue(new Error('db'))
    await t.run()
    expect(out).toMatchObject({ ok: false, error: { code: 'tool_failed' } })
    expect(t.deps.requestHandoff).not.toHaveBeenCalledWith(JOB_ID, 'identity_attempts')
  })
})

describe('my_appointments, package_balance e open_balance', () => {
  const MINE: PatientAppointments = {
    patient: { firstName: 'Maria' },
    upcoming: [
      {
        startsAt: '2026-12-16T10:00:00Z',
        endsAt: '2026-12-16T11:00:00Z',
        service: 'Fisioterapia',
        professional: 'Ana Dias',
        status: 'scheduled',
        room: null,
      },
    ],
    recent: [],
  }

  it('sem paciente identificado: recusam e mandam pedir nome e nascimento', async () => {
    for (const name of ['my_appointments', 'package_balance', 'open_balance']) {
      const out = await call(PATIENT, name, {})
      expect(out).toMatchObject({ ok: false, error: { code: 'not_identified' } })
      expect(out.note).toMatch(/set_subject_patient/)
    }
  })

  it('my_appointments: data no fuso da clínica, só o primeiro nome e nada de id ou preço', async () => {
    const out = await call(PATIENT, 'my_appointments', {}, { appointments: MINE })
    expect(last.deps.patientAppointments).toHaveBeenCalledWith(JOB_ID)
    expect(out).toMatchObject({ ok: true, patient: 'Maria' })
    expect(out.upcoming[0]).toMatchObject({ service: 'Fisioterapia', professional: 'Ana Dias' })
    expect(out.upcoming[0].when).toMatch(/10:00/)
    expect(JSON.stringify(out)).not.toMatch(/startsAt|price|cents/i)
    // O estado vem traduzido, nunca o código interno.
    expect(out.upcoming[0].status).toBe('agendado')
    expect(JSON.stringify(out)).not.toMatch(/pending_payment|no_show|scheduled/)
  })

  it('package_balance: sessões restantes e validade; open_balance: total e contagem, nunca a lista', async () => {
    const pk = await call(
      PATIENT,
      'package_balance',
      {},
      {
        packages: {
          packages: [
            { service: 'Fisioterapia', quantity: 10, remaining: 4, validUntil: '2027-03-01' },
          ],
        },
      },
    )
    expect(pk.packages[0]).toMatchObject({ service: 'Fisioterapia', remaining: 4, of: 10 })
    expect(pk.packages[0].validUntil).toMatch(/2027/)
    const bal = await call(
      PATIENT,
      'open_balance',
      {},
      {
        balance: { totalCents: 12050, count: 2, overdueCount: 1, currency: 'EUR' },
      },
    )
    expect(bal).toMatchObject({ ok: true, count: 2, overdueCount: 1 })
    expect(bal.total).toMatch(/120,50/)
    expect(Object.keys(bal)).not.toEqual(expect.arrayContaining(['items', 'list', 'charges']))
    expect(JSON.stringify(bal)).not.toMatch(/items|charges|dueDate/)
  })

  it('falha do banco é recusa, nunca "sem pacote" nem "sem dívida"', async () => {
    for (const [name, over] of [
      ['my_appointments', { appointments: new Error('db') }],
      ['package_balance', { packages: new Error('db') }],
      ['open_balance', { balance: new Error('db') }],
    ] as const) {
      expect(await call(PATIENT, name, {}, over)).toMatchObject({
        ok: false,
        error: { code: 'tool_failed' },
      })
    }
  })

  it('o Contido sem a ferramenta não a vê', async () => {
    const t = setup({
      context: {
        agents: [
          agent('ag-1', {
            config: { tool_ids: ['send_message', 'handoff_to_human', 'my_appointments'] },
          }),
        ],
      },
    })
    await t.run()
    const names = Object.keys(t.request().tools ?? {})
    expect(names).toContain('my_appointments')
    expect(names).not.toContain('open_balance')
    expect(names).not.toContain('package_balance')
  })
})

describe('classificação', () => {
  it('as leituras são de consulta (medidor e disjuntor); a identificação não', () => {
    for (const id of ['find_free_slots', 'my_appointments', 'package_balance', 'open_balance']) {
      expect(READ_ONLY_TOOLS).toContain(id)
    }
    expect(READ_ONLY_TOOLS).not.toContain('set_subject_patient')
  })
})

describe('a cadeia de envio com os horários oferecidos (turno inteiro)', () => {
  const TOOLS = [...FIND, 'my_appointments']
  async function offer(text: (slot: { label: string; hour: string }) => string) {
    const turn = setup({
      services: [SERVICE],
      slotContext: RAW,
      context: { agents: [agent('ag-1', { config: { tool_ids: TOOLS } })] },
      scripts: [
        async (use) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- formato da ferramenta
          const found = (await use('find_free_slots', { serviceId: 'f1', days: 3 })) as any
          const first = found.slots[0]
          const hour = new Date(first.startsAt).toISOString().slice(11, 16) // Lisboa = UTC no inverno
          await use('send_message', { text: text({ label: first.label, hour }) })
        },
      ],
    })
    await turn.run()
    return turn
  }

  it('o horário que find_free_slots devolveu sai para o paciente (sem passar a equipe)', async () => {
    const turn = await offer(({ label }) => `Tenho ${label}. Serve?`)
    expect(turn.deps.queueReply).toHaveBeenCalledTimes(1)
    expect(turn.deps.requestHandoff).not.toHaveBeenCalledWith(JOB_ID, expect.stringMatching(/veto/))
  })

  it('um horário que a agenda não devolveu é vetado antes do envio', async () => {
    const turn = await offer(() => 'Tenho terça às 17:45. Serve?')
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
  })
})
