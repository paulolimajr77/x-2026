// 1.41-4 (lado do app): parcela de venda não muda de valor nem some pelo Financeiro; reabrir um
// recebimento pede o motivo; o prazo de reabrir é da clínica (Configurações › Pagamentos).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setEntryReopenDays } from '@/lib/clinic/payment-actions'
import * as finance from '@/lib/finance/actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const SALE = 'd0000000-0000-4000-8000-00000000000d'
const SEEN = '2027-01-10T12:00:00.123456+00:00'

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

const PREV = { ok: false, error: null, fieldErrors: {} }
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const valid = {
  description: 'Fisio 2/3',
  amount: '800,00',
  due_date: '2027-01-31',
  category_id: ID,
  status: 'pending',
  recurrence: 'single',
  updated_at: SEEN,
}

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
})

describe('editar o lançamento (updateEntry)', () => {
  const current = (sale: string | null) => ({
    data: { kind: 'income', status: 'pending', paid_at: null, paid_method: null, sale_id: sale },
    error: null,
  })
  const run = (sale: string | null) => {
    const read = chain(current(sale))
    const write = chain({ data: [{ id: ID }], error: null })
    spies.from.mockReturnValueOnce(read.proxy).mockReturnValueOnce(write.proxy)
    return { result: finance.updateEntry(ORG, ID, PREV, form(valid)), read, write }
  }
  const changes = (calls: [string, unknown[]][]) =>
    calls.find(([method]) => method === 'update')![1][0] as Record<string, unknown>

  it('parcela de venda: o valor não vai na gravação (muda só pelo ajuste da venda)', async () => {
    const { result, read, write } = run(SALE)
    expect((await result).ok).toBe(true)
    expect(read.calls.find(([method]) => method === 'select')![1][0]).toContain('sale_id')
    const sent = changes(write.calls)
    expect(sent).not.toHaveProperty('amount_cents')
    expect(sent).toMatchObject({ description: 'Fisio 2/3' })
  })

  it('lançamento sem venda: o valor continua indo na gravação', async () => {
    const { result, write } = run(null)
    expect((await result).ok).toBe(true)
    expect(changes(write.calls)).toMatchObject({ amount_cents: 80000 })
  })
})

describe('eliminar o lançamento (deleteEntry)', () => {
  it('parcela de venda: recusa antes de chamar o banco para apagar', async () => {
    const read = chain({ data: { sale_id: SALE }, error: null })
    spies.from.mockReturnValue(read.proxy)
    expect((await finance.deleteEntry(ORG, ID)).error).toBe('saleEntryLocked')
    expect(read.calls.map(([method]) => method)).not.toContain('delete')
    expect(spies.revalidate).not.toHaveBeenCalled()
  })

  it('lançamento sem venda: apaga como antes', async () => {
    const found = chain({ data: [{ id: ID }], error: null })
    spies.from.mockReturnValue(found.proxy)
    expect((await finance.deleteEntry(ORG, ID)).ok).toBe(true)
    expect(found.calls.map(([method]) => method)).toContain('delete')
  })
})

describe('voltar para pendente (reopenEntry)', () => {
  it('manda o motivo aparado junto com o instante visto', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: null })
    expect((await finance.reopenEntry(ORG, ID, SEEN, '  Valor lançado errado  ')).ok).toBe(true)
    expect(spies.rpc).toHaveBeenCalledWith('reopen_entry', {
      p_org: ORG,
      p_entry_id: ID,
      p_seen_updated_at: SEEN,
      p_reason: 'Valor lançado errado',
    })
  })

  it.each(['', '   ', 'x'.repeat(201)])('motivo %j não chega ao banco', async (reason) => {
    expect((await finance.reopenEntry(ORG, ID, SEEN, reason)).error).toBe('reasonRequired')
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('sem finance.edit nem patients.finance_edit, nada é gravado', async () => {
    spies.permission.mockResolvedValue({ allowed: false })
    expect((await finance.reopenEntry(ORG, ID, SEEN, 'Motivo')).error).toBe('forbidden')
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['reopen_window_closed', 'reopenWindowClosed'],
    ['reason_required', 'reasonRequired'],
    ['sale_entry_locked', 'saleEntryLocked'],
    ['paid_entry_locked', 'paidEntryLocked'],
  ])('erro do banco %s vira %s', async (message, key) => {
    spies.rpc.mockResolvedValue({ data: null, error: { message, code: '22023' } })
    expect((await finance.reopenEntry(ORG, ID, SEEN, 'Motivo')).error).toBe(key)
    expect(spies.log).not.toHaveBeenCalled()
  })

  it.each([
    ['sale_entry_locked', 'saleEntryLocked'],
    ['paid_entry_locked', 'paidEntryLocked'],
  ])('editar: erro do banco %s vira %s', async (message, key) => {
    spies.from
      .mockReturnValueOnce(
        chain({
          data: { kind: 'income', status: 'paid', paid_at: null, paid_method: null },
          error: null,
        }).proxy,
      )
      .mockReturnValueOnce(chain({ data: null, error: { message, code: '23514' } }).proxy)
    expect((await finance.updateEntry(ORG, ID, PREV, form(valid))).error).toBe(key)
    expect(spies.log).not.toHaveBeenCalled()
  })
})

describe('prazo para reabrir (setEntryReopenDays)', () => {
  // Só o Administrador muda o prazo (09/12): a ação pergunta ao banco quem é (is_clinic_admin) antes.
  const asAdmin = (isAdmin: boolean) =>
    spies.rpc.mockImplementation(async (name: string) => ({
      data: name === 'is_clinic_admin' ? isAdmin : null,
      error: null,
    }))
  const prazoSent = () => spies.rpc.mock.calls.some(([name]) => name === 'set_entry_reopen_days')

  it('Administrador: manda o prazo pela função do banco, na clínica ativa', async () => {
    asAdmin(true)
    expect(await setEntryReopenDays(ORG, 30)).toEqual({ ok: true })
    expect(spies.rpc).toHaveBeenCalledWith('set_entry_reopen_days', { p_org: ORG, p_days: 30 })
  })

  it.each([-1, 91, 7.5, Number.NaN])('prazo %s não chega ao banco', async (days) => {
    asAdmin(true)
    expect(await setEntryReopenDays(ORG, days)).toEqual({ ok: false, error: 'invalid_days' })
    expect(prazoSent()).toBe(false)
  })

  it('com clinic_settings.payment_methods_edit mas sem ser Administrador, nada é gravado', async () => {
    asAdmin(false)
    expect(await setEntryReopenDays(ORG, 30)).toEqual({ ok: false, error: 'forbidden' })
    expect(spies.rpc).toHaveBeenCalledWith('is_clinic_admin', { p_org: ORG })
    expect(prazoSent()).toBe(false)
  })

  it('erro do banco invalid_days vira o texto do prazo', async () => {
    spies.rpc.mockImplementation(async (name: string) =>
      name === 'is_clinic_admin'
        ? { data: true, error: null }
        : { data: null, error: { message: 'invalid_days', code: '22023' } },
    )
    expect(await setEntryReopenDays(ORG, 30)).toEqual({ ok: false, error: 'invalid_days' })
  })

  it('erro forbidden do banco (42501) vira forbidden, mesmo para quem a tela achou Administrador', async () => {
    spies.rpc.mockImplementation(async (name: string) =>
      name === 'is_clinic_admin'
        ? { data: true, error: null }
        : { data: null, error: { message: 'forbidden', code: '42501' } },
    )
    expect(await setEntryReopenDays(ORG, 30)).toEqual({ ok: false, error: 'forbidden' })
  })
})

describe('textos (pt-BR e pt-PT)', () => {
  const paths = [
    'finance.errors.saleEntryLocked',
    'finance.errors.paidEntryLocked',
    'finance.errors.reopenWindowClosed',
    'finance.errors.reasonRequired',
    'finance.reopen.reason',
    'finance.reopen.windowClosed',
    'finance.panel.saleLocked',
    'paymentSettings.reopenDays.title',
    'paymentSettings.reopenDays.label',
    'paymentSettings.reopenDays.hint',
    'paymentSettings.reopenDays.save',
    'paymentSettings.errors.invalid_days',
  ]
  const read = (messages: object, path: string) =>
    path
      .split('.')
      .reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], messages)
  it.each(paths)('%s existe nas duas línguas', (path) => {
    for (const messages of [ptBR, ptPT]) {
      expect(typeof read(messages, path)).toBe('string')
    }
  })
})
