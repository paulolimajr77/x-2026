// Serviços que o paciente tem com saldo (1.42-l): regra única da lista da tela e da recusa no servidor.
import { describe, expect, it, vi } from 'vitest'
import { heldServiceIds } from '@/lib/agenda/held-services'
import type { AppSupabaseClient } from '@/lib/supabase/types'

type Err = { message: string } | null

/** Cliente falso: vendas já filtradas pelo servidor (não canceladas) e o saldo de cada uma. */
function fake(opts: {
  sales: { id: string; service_id: string }[]
  balances?: { sale_id: string; unscheduled: number }[]
  salesError?: Err
  balancesError?: Err
}) {
  const filters: [string, unknown][] = []
  const chain = {
    select: () => chain,
    eq: (col: string, v: unknown) => (filters.push([col, v]), chain),
    is: (col: string, v: unknown) => (filters.push([col, v]), chain),
    then: (ok: (r: unknown) => unknown) =>
      Promise.resolve({ data: opts.sales, error: opts.salesError ?? null }).then(ok),
  }
  const rpc = vi.fn(async () => ({ data: opts.balances ?? [], error: opts.balancesError ?? null }))
  const client = { from: () => chain, rpc } as unknown as AppSupabaseClient
  return { client, rpc, filters }
}

describe('heldServiceIds', () => {
  it('só conta venda com saldo a marcar e sem repetir o serviço', async () => {
    const { client, rpc } = fake({
      sales: [
        { id: 's1', service_id: 'plano' },
        { id: 's2', service_id: 'plano' },
        { id: 's3', service_id: 'pacote' },
      ],
      balances: [
        { sale_id: 's1', unscheduled: 3 },
        { sale_id: 's2', unscheduled: 1 },
        { sale_id: 's3', unscheduled: 0 },
      ],
    })
    const r = await heldServiceIds(client, 'org', 'pac')
    expect(r).toEqual({ ids: ['plano'], error: null, what: '' })
    expect(rpc).toHaveBeenCalledWith('sale_balances', {
      p_org: 'org',
      p_sale_ids: ['s1', 's2', 's3'],
    })
  })

  it('filtra pela clínica e pelo paciente, e ignora venda cancelada', async () => {
    const { client, filters } = fake({ sales: [] })
    await heldServiceIds(client, 'org-a', 'pac-1')
    expect(filters).toEqual([
      ['organization_id', 'org-a'],
      ['patient_id', 'pac-1'],
      ['cancelled_at', null],
    ])
  })

  it('paciente sem venda: lista vazia e nem chama o saldo', async () => {
    const { client, rpc } = fake({ sales: [] })
    expect(await heldServiceIds(client, 'org', 'pac')).toEqual({ ids: [], error: null, what: '' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('erro ao ler as vendas ou o saldo volta como erro, sem lista parcial', async () => {
    const a = await heldServiceIds(
      fake({ sales: [], salesError: { message: 'x' } }).client,
      'o',
      'p',
    )
    expect(a).toMatchObject({ ids: [], error: { message: 'x' }, what: 'as vendas do paciente' })
    const b = await heldServiceIds(
      fake({ sales: [{ id: 's', service_id: 'a' }], balancesError: { message: 'y' } }).client,
      'o',
      'p',
    )
    expect(b).toMatchObject({ ids: [], error: { message: 'y' }, what: 'o saldo das vendas' })
  })
})
