import { describe, expect, it } from 'vitest'
import { readPatientEdit } from '@/lib/patients/edit-data'

// Banco de mentira: a 1ª leitura por id em `patients` é o próprio paciente; as demais são vínculos.
function fakeDb(row: Record<string, unknown>, link: { data: unknown; error: unknown }) {
  let patientReads = 0
  return {
    from(table: string) {
      let result: { data: unknown; error: unknown } = { data: [], error: null }
      if (table === 'patients') {
        patientReads += 1
        result = patientReads === 1 ? { data: row, error: null } : link
      }
      const chain: Record<string, unknown> = {}
      for (const name of ['select', 'eq']) chain[name] = () => chain
      chain.order = () => Promise.resolve(result)
      chain.single = () =>
        Promise.resolve(result.data ? result : { data: null, error: { message: 'no rows' } })
      chain.maybeSingle = () => Promise.resolve(result)
      return chain
    },
  } as never
}

const row = { full_name: 'Ana', updated_at: 'x', responsible_patient_id: 'resp-1' }

describe('readPatientEdit', () => {
  it('vínculo escondido pela regra de acesso não derruba a edição e é preservado', async () => {
    const result = await readPatientEdit(
      fakeDb(row, { data: null, error: null }),
      'org',
      'p1',
      'Sem acesso',
    )
    expect(result.edit.responsible).toEqual({
      id: 'resp-1',
      full_name: 'Sem acesso',
      preferred_name: null,
      phone_last4: null,
    })
  })

  it('erro real na leitura do vínculo continua a lançar', async () => {
    await expect(
      readPatientEdit(fakeDb(row, { data: null, error: { message: 'caiu' } }), 'org', 'p1', 'x'),
    ).rejects.toThrow('caiu')
  })

  it('marca o responsável legal já autorizado', async () => {
    const result = await readPatientEdit(
      fakeDb(
        { full_name: 'Ana', updated_at: 'x', guardian_consent_at: '2026-01-01' },
        {
          data: null,
          error: null,
        },
      ),
      'org',
      'p1',
      'x',
    )
    expect(result.edit.guardianConsented).toBe(true)
  })
})
