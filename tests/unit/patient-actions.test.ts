// createPatient: telefone repetido não grava sem decisão; a decisão vale; a clínica é a ativa.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPatient, searchPatients } from '@/lib/patients/actions'
import { INITIAL_PATIENT_STATE } from '@/lib/patients/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const MARIA = 'c0000000-0000-4000-8000-00000000000c'

const db = vi.hoisted(() => ({
  found: [] as { id: string; full_name: string; responsible_patient_id?: string | null }[],
  holders: [] as { id: string; full_name: string }[],
  asked: vi.fn(),
  insertError: null as null | { code: string; message: string },
  rpc: vi.fn(),
  insert: vi.fn(),
  denied: [] as string[],
}))

vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    country: 'PT',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({
  checkPermission: async (key: string) => ({ allowed: !db.denied.includes(key) }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    rpc: db.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          in: (_: string, ids: string[]) => ({
            is: async () => {
              db.asked(ids)
              return { data: db.holders.filter((h) => ids.includes(h.id)), error: null }
            },
          }),
        }),
      }),
      insert: (row: unknown) => {
        db.insert(row)
        return Promise.resolve({ error: db.insertError })
      },
    }),
  }),
}))

const form = (extra: Record<string, string> = {}) => {
  const data = new FormData()
  const values = { full_name: 'João Silva', phone: '912 345 678', ...extra }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const create = (data: FormData) => createPatient(ORG, INITIAL_PATIENT_STATE, data)

beforeEach(() => {
  vi.clearAllMocks()
  db.found = []
  db.holders = []
  db.insertError = null
  db.denied = []
  db.rpc.mockImplementation(async () => ({ data: db.found, error: null }))
})

describe('createPatient', () => {
  it('telefone novo grava na clínica ativa, nunca na do formulário', async () => {
    const result = await create(form({ organization_id: MARIA }))
    expect(result.ok).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith('find_patients_by_phone', {
      p_org: ORG,
      p_phone: '+351912345678',
    })
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({ organization_id: ORG, phone_e164: '+351912345678' }),
    )
    expect(db.insert.mock.calls[0][0]).not.toHaveProperty('guardian_consent')
  })

  it('telefone repetido sem decisão devolve quem usa e NÃO grava', async () => {
    db.found = [{ id: MARIA, full_name: 'Maria Silva' }]
    const result = await create(form())
    expect(result).toMatchObject({ ok: false, duplicates: [{ id: MARIA, name: 'Maria Silva' }] })
    expect(db.insert).not.toHaveBeenCalled()
  })

  it('"é dependente de" grava o responsável e o parentesco', async () => {
    db.found = [{ id: MARIA, full_name: 'Maria Silva' }]
    const result = await create(
      form({ duplicateDecision: 'dependent', responsibleId: MARIA, relationship: 'parent' }),
    )
    expect(result.ok).toBe(true)
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        responsible_patient_id: MARIA,
        responsible_relationship: 'parent',
      }),
    )
  })

  it('"é dependente de" sem parentesco não grava', async () => {
    db.found = [{ id: MARIA, full_name: 'Maria Silva' }]
    const result = await create(form({ duplicateDecision: 'dependent', responsibleId: MARIA }))
    expect(result.ok).toBe(false)
    expect(db.insert).not.toHaveBeenCalled()
  })

  it('"cadastrar mesmo assim" grava sem responsável', async () => {
    db.found = [{ id: MARIA, full_name: 'Maria Silva' }]
    const result = await create(form({ duplicateDecision: 'create_anyway' }))
    expect(result.ok).toBe(true)
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({ responsible_patient_id: null }),
    )
  })

  it('autorização do responsável só é gravada para menor', async () => {
    await create(form({ guardian_consent: 'on', birth_date: '2020-01-01' }))
    expect(db.insert.mock.calls[0][0].guardian_consent_at).toEqual(expect.any(String))
    await create(form({ guardian_consent: 'on', birth_date: '1980-01-01' }))
    expect(db.insert.mock.calls[1][0].guardian_consent_at).toBeNull()
  })

  it('campo inválido volta com a chave do erro e não consulta o banco', async () => {
    const result = await create(form({ phone: '123' }))
    expect(result.fieldErrors).toEqual({ phone: 'invalidPhone' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it.each([
    [{ code: '23514', message: 'invalid_birth_date' }, 'review'],
    [{ code: '23503', message: 'violates foreign key' }, 'invalidReference'],
    [{ code: '42501', message: 'row-level security' }, 'forbidden'],
    [{ code: 'XX000', message: 'boom' }, 'generic'],
  ])('erro do banco %j vira %s', async (error, key) => {
    db.insertError = error
    expect((await create(form())).error).toBe(key)
  })
})

describe('quem pode ser responsável', () => {
  const FILHO = 'd0000000-0000-4000-8000-00000000000d'

  it('número de um dependente: oferece o titular, não o dependente', async () => {
    db.found = [{ id: FILHO, full_name: 'Filho Silva', responsible_patient_id: MARIA }]
    db.holders = [{ id: MARIA, full_name: 'Maria Silva' }]
    const result = await create(form())
    expect(result.duplicates).toEqual([{ id: FILHO, name: 'Filho Silva' }])
    expect(result.responsibles).toEqual([{ id: MARIA, name: 'Maria Silva' }])
    expect(db.insert).not.toHaveBeenCalled()
  })

  it('titular e dependente no mesmo número: só o titular, sem repetir', async () => {
    db.found = [
      { id: MARIA, full_name: 'Maria Silva', responsible_patient_id: null },
      { id: FILHO, full_name: 'Filho Silva', responsible_patient_id: MARIA },
    ]
    const result = await create(form())
    expect(result.responsibles).toEqual([{ id: MARIA, name: 'Maria Silva' }])
    expect(db.asked).not.toHaveBeenCalled()
  })

  it('a busca de responsável pede só titulares; a comum, todos', async () => {
    await searchPatients(ORG, 'ma', true)
    await searchPatients(ORG, 'ma')
    expect(db.rpc.mock.calls.map((c) => c[1].p_only_holders)).toEqual([true, false])
  })

  it('quem só agenda (sem ver pacientes) também busca pelo nome; sem as duas, não', async () => {
    db.denied = ['patients.view']
    expect((await searchPatients(ORG, 'ma')).ok).toBe(true)
    db.denied = ['patients.view', 'agenda.create']
    expect((await searchPatients(ORG, 'ma')).error).toBe('forbidden')
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['responsible_is_dependent', 'responsibleIsDependent'],
    ['patient_has_dependents', 'patientHasDependents'],
    ['guardian_consent_not_minor', 'consentNotMinor'],
    ['guardian_consent_locked', 'consentLocked'],
  ])('%s vira %s, com texto nas duas línguas', async (message, key) => {
    db.insertError = { code: '23514', message }
    expect((await create(form())).error).toBe(key)
    for (const messages of [ptBR, ptPT]) {
      expect((messages.patients.errors as Record<string, string>)[key]).toBeTruthy()
    }
  })
})
