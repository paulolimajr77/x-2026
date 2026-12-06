import { describe, expect, it } from 'vitest'
import { hideCancelledOfArchived } from '@/lib/agenda/hide-archived'

const row = (id: string, patient_id: string, status: string) => ({ id, patient_id, status })

describe('agenda: desmarcado de paciente excluído some', () => {
  const rows = [
    row('1', 'p-excluido', 'cancelled'),
    row('2', 'p-excluido', 'done'),
    row('3', 'p-excluido', 'no_show'),
    row('4', 'p-ativo', 'cancelled'),
    row('5', 'p-excluido', 'scheduled'),
  ]
  const archived = new Set(['p-excluido'])

  it('tira só o desmarcado de quem está arquivado', () => {
    expect(hideCancelledOfArchived(rows, archived).map((r) => r.id)).toEqual(['2', '3', '4', '5'])
  })

  it('sem arquivados não muda nada', () => {
    expect(hideCancelledOfArchived(rows, new Set())).toEqual(rows)
  })
})
