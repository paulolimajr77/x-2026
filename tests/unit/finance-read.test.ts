import { describe, expect, it, vi } from 'vitest'
import { readPatientNames } from '@/lib/finance/read'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`)
type Args = { p_org: string; p_ids: string[] }

const answer = async (_: string, args: Args) => ({
  data: args.p_ids.map((id) => ({ id, full_name: `Nome ${id}` })),
  error: null,
})

describe('readPatientNames', () => {
  it('pede os nomes em lotes, sempre na clínica informada, e junta tudo', async () => {
    const rpc = vi.fn(answer)
    const names = await readPatientNames({ rpc }, ORG, [...ids(2450), 'p0', 'p1'])
    expect(names.size).toBe(2450)
    expect(names.get('p2449')).toBe('Nome p2449')
    expect(rpc.mock.calls.length).toBeGreaterThan(2)
    for (const [fn, args] of rpc.mock.calls) {
      expect(fn).toBe('finance_patient_labels')
      expect(args.p_org).toBe(ORG)
      // Abaixo do limite de linhas por resposta do banco (1000).
      expect(args.p_ids.length).toBeLessThanOrEqual(200)
    }
    // Sem repetir id.
    expect(rpc.mock.calls.flatMap(([, a]) => a.p_ids)).toHaveLength(2450)
  })

  it('nome nulo (paciente fora do alcance de quem pede) fica fora do mapa', async () => {
    const rpc = vi.fn(async (_: string, args: Args) => ({
      data: args.p_ids.map((id) => ({ id, full_name: id === 'p1' ? null : `Nome ${id}` })),
      error: null,
    }))
    const names = await readPatientNames({ rpc }, ORG, ['p0', 'p1'])
    expect(names.get('p0')).toBe('Nome p0')
    expect(names.has('p1')).toBe(false)
  })

  it('sem paciente nenhum não pergunta nada', async () => {
    const rpc = vi.fn(answer)
    expect((await readPatientNames({ rpc }, ORG, [])).size).toBe(0)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('falha em qualquer lote é erro, nunca nome faltando em silêncio', async () => {
    const rpc = vi
      .fn(answer)
      .mockImplementationOnce(answer)
      .mockResolvedValueOnce({ data: null as never, error: { message: 'boom' } as never })
    await expect(readPatientNames({ rpc }, ORG, ids(500))).rejects.toThrow('boom')
  })
})
