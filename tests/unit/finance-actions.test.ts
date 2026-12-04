// Ações do financeiro: a clínica é sempre a ativa, cada ação exige a sua permissão e o erro do
// banco vira chave de texto.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as finance from '@/lib/finance/actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'

const spies = vi.hoisted(() => ({
  permission: vi.fn(),
  revalidate: vi.fn(),
  log: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}))
vi.mock('@/lib/tenancy/write-org', () => ({
  getOrgForWrite: async () => ({
    org: {
      id: 'b0000000-0000-4000-8000-00000000000b',
      country: 'PT',
      locale: 'pt-PT',
      timezone: 'Europe/Lisbon',
    },
    refusal: null,
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: spies.permission }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc, from: spies.from }),
}))
vi.mock('next/cache', () => ({ revalidatePath: spies.revalidate }))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.log }))

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const valid = {
  description: 'Renda',
  amount: '800,00',
  due_date: '2027-01-31',
  category_id: ID,
  status: 'pending',
  recurrence: 'single',
  client_request_id: '77000000-0000-4000-8000-000000000001',
}
const PREV = { ok: false, error: null, fieldErrors: {} }

/** Cadeia do cliente do banco: qualquer método devolve ela mesma; o await devolve o resultado. */
function chain(result: unknown) {
  const calls: [string, unknown[]][] = []
  const proxy: unknown = new Proxy(
    {},
    {
      get(_, method: string) {
        if (method === 'then') return (resolve: (v: unknown) => void) => resolve(result)
        return (...args: unknown[]) => {
          calls.push([method, args])
          return proxy
        }
      },
    },
  )
  return { proxy, calls }
}

beforeEach(() => {
  vi.resetAllMocks()
  spies.permission.mockResolvedValue({ allowed: true })
  spies.rpc.mockResolvedValue({ data: [ID], error: null })
})

describe('permissão de cada ação', () => {
  it.each([
    ['createEntry', 'finance.create', () => finance.createEntry(ORG, 'expense', PREV, form(valid))],
    ['updateEntry', 'finance.edit', () => finance.updateEntry(ORG, ID, PREV, form(valid))],
    ['deleteEntry', 'finance.delete', () => finance.deleteEntry(ORG, ID)],
    ['markEntryPaid', 'finance.edit', () => finance.markEntryPaid(ORG, ID, PREV, form({}))],
    ['addCategory', 'finance.edit', () => finance.addCategory(ORG, 'income', PREV, form({}))],
    ['renameCategory', 'finance.edit', () => finance.renameCategory(ORG, ID, PREV, form({}))],
    ['setCategoryArchived', 'finance.edit', () => finance.setCategoryArchived(ORG, ID, true)],
  ])('%s exige %s e, sem ela, nada é gravado', async (_, key, call) => {
    spies.permission.mockResolvedValue({ allowed: false })
    expect((await call()).error).toBe('forbidden')
    expect(spies.permission).toHaveBeenCalledWith(key)
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.from).not.toHaveBeenCalled()
  })
})

describe('createEntry', () => {
  it('grava o lote na clínica ativa, nunca na que vier no formulário', async () => {
    const result = await finance.createEntry(
      ORG,
      'expense',
      PREV,
      form({ ...valid, organization_id: ID, recurrence: 'fixed', interval: 'monthly' }),
    )
    expect(result).toEqual({ ok: true, error: null, fieldErrors: {} })
    const [name, args] = spies.rpc.mock.calls[0]
    expect(name).toBe('create_finance_entries')
    expect(args.p_org).toBe(ORG)
    expect(args.p_entries).toHaveLength(12)
    expect(JSON.stringify(args.p_entries)).not.toContain('organization_id')
    expect(spies.revalidate).toHaveBeenCalledWith('/financeiro/lancamentos')
  })

  it('manda o identificador do pedido da tela; sem ele nada é gravado', async () => {
    expect((await finance.createEntry(ORG, 'expense', PREV, form(valid))).ok).toBe(true)
    expect(spies.rpc.mock.calls[0][1].p_request_id).toBe(valid.client_request_id)
    for (const client_request_id of ['', 'abc']) {
      spies.rpc.mockClear()
      const result = await finance.createEntry(
        ORG,
        'expense',
        PREV,
        form({ ...valid, client_request_id }),
      )
      expect(result.error).toBe('invalidEntries')
      expect(spies.rpc).not.toHaveBeenCalled()
    }
  })

  it('campo errado volta com a chave do campo e não grava', async () => {
    const result = await finance.createEntry(ORG, 'expense', PREV, form({ ...valid, amount: '0' }))
    expect(result).toMatchObject({ error: 'review', fieldErrors: { amount: 'invalidAmount' } })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('tipo desconhecido é recusado', async () => {
    const result = await finance.createEntry(ORG, 'outro' as never, PREV, form(valid))
    expect(result.error).toBe('generic')
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    [{ message: 'invalid_payment_method', code: '22023' }, 'invalidMethod'],
    [{ message: 'new row violates row-level security policy', code: '42501' }, 'forbidden'],
    [{ message: 'violates foreign key constraint', code: '23503' }, 'invalidReference'],
    [{ message: 'invalid_entries', code: '22023' }, 'invalidEntries'],
    [{ message: 'category_archived', code: '23514' }, 'categoryArchived'],
  ])('erro do banco %o vira %s', async (error, key) => {
    spies.rpc.mockResolvedValue({ data: null, error })
    const result = await finance.createEntry(ORG, 'expense', PREV, form(valid))
    expect(result.error).toBe(key)
    expect(spies.log).not.toHaveBeenCalled()
    expect(spies.revalidate).not.toHaveBeenCalled()
  })

  it('erro desconhecido vira "generic" e vai para o registro de erros', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: { message: 'boom', code: 'XX000' } })
    expect((await finance.createEntry(ORG, 'expense', PREV, form(valid))).error).toBe('generic')
    expect(spies.log).toHaveBeenCalledOnce()
  })
})

describe('updateEntry', () => {
  // Como o banco devolve: com microssegundos. Tem de voltar igual, letra por letra.
  const SEEN = '2027-01-10T12:00:00.123456+00:00'
  const current = {
    data: { kind: 'expense', status: 'pending', paid_at: null, paid_method: null },
    error: null,
  }
  const run = (extra: Record<string, string>, written: unknown) => {
    const read = chain(current)
    const write = chain(written)
    spies.from.mockReturnValueOnce(read.proxy).mockReturnValueOnce(write.proxy)
    const result = finance.updateEntry(ORG, ID, PREV, form({ ...valid, ...extra }))
    return { result, read, write }
  }

  it('lê e grava só na clínica ativa, e só se o lançamento ainda é o que a tela viu', async () => {
    const { result, read, write } = run({ updated_at: SEEN }, { data: [{ id: ID }], error: null })
    expect((await result).ok).toBe(true)
    expect(read.calls).toContainEqual(['eq', ['organization_id', ORG]])
    expect(write.calls).toContainEqual(['eq', ['organization_id', ORG]])
    expect(write.calls).toContainEqual(['eq', ['id', ID]])
    expect(write.calls).toContainEqual(['eq', ['updated_at', SEEN]])
  })

  it('nenhuma linha gravada: o lançamento mudou, e a tela é avisada', async () => {
    const { result } = run({ updated_at: SEEN }, { data: [], error: null })
    expect((await result).error).toBe('entryChanged')
    expect(spies.revalidate).not.toHaveBeenCalled()
  })

  it('sem o instante visto pela tela nada é gravado', async () => {
    for (const updated_at of ['', 'ontem']) {
      vi.clearAllMocks()
      const result = await finance.updateEntry(ORG, ID, PREV, form({ ...valid, updated_at }))
      expect(result.error).toBe('entryChanged')
      expect(spies.from).not.toHaveBeenCalled()
    }
  })

  it('o que vier de repetição no formulário é descartado', async () => {
    const { result, write } = run(
      { updated_at: SEEN, recurrence: 'installments', count: '1', interval: 'x' },
      { data: [{ id: ID }], error: null },
    )
    expect((await result).ok).toBe(true)
    const [, [changes]] = write.calls.find(([method]) => method === 'update')!
    expect(Object.keys(changes as object).filter((k) => /recurrence|installment/.test(k))).toEqual(
      [],
    )
  })
})

describe('markEntryPaid', () => {
  it('manda a clínica ativa, o instante do dia escolhido e a forma', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: null })
    const result = await finance.markEntryPaid(
      ORG,
      ID,
      PREV,
      form({ paid_day: '2026-01-15', paid_method: 'mbway' }),
    )
    expect(result.ok).toBe(true)
    expect(spies.rpc).toHaveBeenCalledWith('mark_entry_paid', {
      p_org: ORG,
      p_entry_id: ID,
      p_paid_at: '2026-01-15T12:00:00.000Z',
      p_method: 'mbway',
    })
  })

  it('recusa dia no futuro e dia que não existe', async () => {
    for (const [paid_day, key] of [
      ['2199-01-01', 'futureDate'],
      ['2026-02-30', 'invalidDate'],
    ]) {
      const result = await finance.markEntryPaid(ORG, ID, PREV, form({ paid_day }))
      expect(result.fieldErrors.paid_day).toBe(key)
    }
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('já pago vira "alreadyPaid"', async () => {
    spies.rpc.mockResolvedValue({
      data: null,
      error: { message: 'entry_already_paid', code: '22023' },
    })
    const result = await finance.markEntryPaid(ORG, ID, PREV, form({ paid_day: '2026-01-15' }))
    expect(result.error).toBe('alreadyPaid')
  })
})

describe('apagar e categorias', () => {
  it('apaga só na clínica ativa; zero linhas é recusa', async () => {
    const found = chain({ data: [{ id: ID }], error: null })
    spies.from.mockReturnValue(found.proxy)
    expect((await finance.deleteEntry(ORG, ID)).ok).toBe(true)
    expect(found.calls).toContainEqual(['eq', ['organization_id', ORG]])
    spies.from.mockReturnValue(chain({ data: [], error: null }).proxy)
    expect((await finance.deleteEntry(ORG, ID)).error).toBe('notFound')
  })

  it('categoria nova nasce na clínica ativa; nome repetido é recusado', async () => {
    const ok = chain({ error: null })
    spies.from.mockReturnValue(ok.proxy)
    expect((await finance.addCategory(ORG, 'income', PREV, form({ name: ' Aulas ' }))).ok).toBe(
      true,
    )
    expect(ok.calls).toContainEqual([
      'insert',
      [{ organization_id: ORG, kind: 'income', name: 'Aulas' }],
    ])
    spies.from.mockReturnValue(chain({ error: { message: 'dup', code: '23505' } }).proxy)
    const again = await finance.addCategory(ORG, 'income', PREV, form({ name: 'Aulas' }))
    expect(again.error).toBe('duplicateName')
    const empty = await finance.addCategory(ORG, 'income', PREV, form({ name: '  ' }))
    expect(empty.error).toBe('categoryName')
  })
})
