// createPatient: telefone repetido não grava sem decisão; a decisão vale; a clínica é a ativa.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  archivePatient,
  createPatient,
  searchPatients,
  setPatientStatus,
  updatePatient,
} from '@/lib/patients/actions'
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
  updateRow: null as unknown,
  updateRows: [{ id: 'c0000000-0000-4000-8000-00000000000c' }] as { id: string }[],
  updateError: null as null | { code: string; message: string },
  updateEq: [] as [string, unknown][],
  // 1.41-6: a releitura depois de 0 linhas gravadas diz se o paciente ainda existe na clínica.
  stillThere: false,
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
      select: () => {
        const reread: Record<string, unknown> = {
          eq: () => reread,
          is: () => reread,
          maybeSingle: async () => ({
            data: db.stillThere ? { id: 'c0000000-0000-4000-8000-00000000000c' } : null,
            error: null,
          }),
        }
        return {
          eq: () => ({
            ...reread,
            in: (_: string, ids: string[]) => ({
              is: async () => {
                db.asked(ids)
                return { data: db.holders.filter((h) => ids.includes(h.id)), error: null }
              },
            }),
          }),
        }
      },
      insert: (row: unknown) => {
        db.insert(row)
        return Promise.resolve({ error: db.insertError })
      },
      update: (row: unknown) => {
        db.updateRow = row
        db.updateEq = []
        type Chain = {
          eq: (col: string, val: unknown) => Chain
          is: (col: string, val: unknown) => Chain
          select: () => Promise<{
            data: { id: string }[] | null
            error: { code: string; message: string } | null
          }>
        }
        const chain: Chain = {
          eq: (col: string, val: unknown) => {
            db.updateEq.push([col, val])
            return chain
          },
          is: (col: string, val: unknown) => {
            db.updateEq.push([col, val])
            return chain
          },
          select: async () => ({ data: db.updateRows, error: db.updateError }),
        }
        return chain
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
  db.updateRow = null
  db.updateRows = [{ id: 'c0000000-0000-4000-8000-00000000000c' }]
  db.updateError = null
  db.updateEq = []
  db.stillThere = false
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

describe('updatePatient', () => {
  const ORG2 = 'b0000000-0000-4000-8000-00000000000b'
  const ID = 'c0000000-0000-4000-8000-00000000000c'
  const form = (extra: Record<string, string> = {}) => {
    const d = new FormData()
    for (const [k, v] of Object.entries({
      full_name: 'João Silva',
      phone: '912 345 678',
      ...extra,
    }))
      d.set(k, v)
    return d
  }

  it('sem permissão não grava', async () => {
    db.denied = ['patients.edit']
    const result = await updatePatient(
      ORG2,
      ID,
      INITIAL_PATIENT_STATE,
      form({ updated_at: '2026-01-01T00:00:00Z' }),
    )
    expect(result.error).toBe('forbidden')
    expect(db.updateRow).toBeNull()
  })

  it('documento vazio não entra na gravação', async () => {
    db.denied = []
    const result = await updatePatient(
      ORG2,
      ID,
      INITIAL_PATIENT_STATE,
      form({ updated_at: '2026-01-01T00:00:00Z' }),
    )
    expect(result.ok).toBe(true)
    expect(db.updateRow).not.toHaveProperty('tax_id')
  })

  it('documento preenchido substitui', async () => {
    db.denied = []
    const result = await updatePatient(
      ORG2,
      ID,
      INITIAL_PATIENT_STATE,
      form({ tax_id: '123456789', updated_at: '2026-01-01T00:00:00Z' }),
    )
    expect(result.ok).toBe(true)
    expect((db.updateRow as { tax_id?: string | null }).tax_id).toBe('123456789')
  })

  it('filtra por organization_id, id e updated_at', async () => {
    db.denied = []
    db.updateRows = [{ id: ID }]
    await updatePatient(
      ORG2,
      ID,
      INITIAL_PATIENT_STATE,
      form({ updated_at: '2026-01-01T00:00:00Z' }),
    )
    const cols = db.updateEq.map(([c]) => c)
    expect(cols).toContain('id')
    expect(cols).toContain('organization_id')
    expect(cols).toContain('updated_at')
    expect(db.updateEq).toContainEqual(['archived_at', null])
  })

  it('zero linhas vira erro', async () => {
    db.denied = []
    db.updateRows = []
    const result = await updatePatient(
      ORG2,
      ID,
      INITIAL_PATIENT_STATE,
      form({ updated_at: '2026-01-01T00:00:00Z' }),
    )
    expect(result.error).toBe('notFound')
  })

  // 1.41-6: 0 linhas com a versão velha, paciente ainda lá = outra pessoa mexeu: "o cadastro mudou".
  it('versão velha (o paciente existe, 0 linhas gravadas) vira patientChanged', async () => {
    db.denied = []
    db.updateRows = []
    db.stillThere = true
    const result = await updatePatient(
      ORG2,
      ID,
      INITIAL_PATIENT_STATE,
      form({ updated_at: '2026-01-01T00:00:00Z' }),
    )
    expect(result.error).toBe('patientChanged')
  })
})

describe('setPatientStatus', () => {
  const ORG2 = 'b0000000-0000-4000-8000-00000000000b'
  const ID = 'c0000000-0000-4000-8000-00000000000c'
  it('sem permissão não grava', async () => {
    db.denied = ['patients.edit']
    const result = await setPatientStatus(ORG2, ID, 'inactive', '2026-01-01T00:00:00Z')
    expect(result.error).toBe('forbidden')
    expect(db.updateRow).toBeNull()
  })
  it('filtra por organization_id, id e updated_at', async () => {
    db.denied = []
    db.updateRows = [{ id: ID }]
    await setPatientStatus(ORG2, ID, 'inactive', '2026-01-01T00:00:00Z')
    const cols = db.updateEq.map(([c]) => c)
    expect(cols).toContain('id')
    expect(cols).toContain('organization_id')
    expect(cols).toContain('updated_at')
  })
  it('zero linhas vira erro', async () => {
    db.denied = []
    db.updateRows = []
    const result = await setPatientStatus(ORG2, ID, 'inactive', '2026-01-01T00:00:00Z')
    expect(result.error).toBe('notFound')
  })
  it('versão velha (o paciente existe, 0 linhas gravadas) vira patientChanged', async () => {
    db.denied = []
    db.updateRows = []
    db.stillThere = true
    const result = await setPatientStatus(ORG2, ID, 'inactive', '2026-01-01T00:00:00Z')
    expect(result.error).toBe('patientChanged')
  })
})

describe('archivePatient', () => {
  const ORG2 = 'b0000000-0000-4000-8000-00000000000b'
  const ID = 'c0000000-0000-4000-8000-00000000000c'
  it('sem patients.edit não grava', async () => {
    db.denied = ['patients.edit']
    const result = await archivePatient(ORG2, ID, '2026-01-01T00:00:00Z')
    expect(result.error).toBe('forbidden')
    expect(db.updateRow).toBeNull()
  })
  it('sem patients.archive não grava', async () => {
    db.denied = ['patients.archive']
    const result = await archivePatient(ORG2, ID, '2026-01-01T00:00:00Z')
    expect(result.error).toBe('forbidden')
    expect(db.updateRow).toBeNull()
  })
  it('filtra por organization_id, id e updated_at', async () => {
    db.denied = []
    db.updateRows = [{ id: ID }]
    await archivePatient(ORG2, ID, '2026-01-01T00:00:00Z')
    const cols = db.updateEq.map(([c]) => c)
    expect(cols).toContain('id')
    expect(cols).toContain('organization_id')
    expect(cols).toContain('updated_at')
  })
  it('zero linhas vira erro', async () => {
    db.denied = []
    db.updateRows = []
    const result = await archivePatient(ORG2, ID, '2026-01-01T00:00:00Z')
    expect(result.error).toBe('notFound')
  })
  it('versão velha (o paciente existe, 0 linhas gravadas) vira patientChanged', async () => {
    db.denied = []
    db.updateRows = []
    db.stillThere = true
    const result = await archivePatient(ORG2, ID, '2026-01-01T00:00:00Z')
    expect(result.error).toBe('patientChanged')
  })
})

// 1.32-G: sem o updated_at visto, a gravação é recusada (nunca "pula a trava").
describe('trava de versão obrigatória (1.32-G)', () => {
  const ORG2 = 'b0000000-0000-4000-8000-00000000000b'
  const ID = 'c0000000-0000-4000-8000-00000000000c'
  const form = (extra: Record<string, string> = {}) => {
    const d = new FormData()
    for (const [k, v] of Object.entries({
      full_name: 'João Silva',
      phone: '912 345 678',
      ...extra,
    }))
      d.set(k, v)
    return d
  }

  beforeEach(() => {
    db.denied = []
    db.updateRow = null
    db.updateRows = [{ id: ID }]
  })

  it('updatePatient sem updated_at recusa e não grava', async () => {
    const result = await updatePatient(ORG2, ID, INITIAL_PATIENT_STATE, form())
    expect(result.error).toBe('patientChanged')
    expect(db.updateRow).toBeNull()
  })

  it('updatePatient com updated_at vazio recusa e não grava', async () => {
    const result = await updatePatient(ORG2, ID, INITIAL_PATIENT_STATE, form({ updated_at: '' }))
    expect(result.error).toBe('patientChanged')
    expect(db.updateRow).toBeNull()
  })

  it('setPatientStatus sem updated_at recusa e não grava', async () => {
    for (const seen of [undefined, null, '', new FormData(), { updated_at: null }]) {
      db.updateRow = null
      const result = await setPatientStatus(ORG2, ID, 'inactive', seen)
      expect(result.error).toBe('patientChanged')
      expect(db.updateRow).toBeNull()
    }
  })

  it('archivePatient sem updated_at recusa e não grava', async () => {
    for (const seen of [undefined, null, '', new FormData(), { updated_at: null }]) {
      db.updateRow = null
      const result = await archivePatient(ORG2, ID, seen)
      expect(result.error).toBe('patientChanged')
      expect(db.updateRow).toBeNull()
    }
  })
})
