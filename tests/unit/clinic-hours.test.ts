// Leitura e validação do formulário de horários (tarefa 1.3).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HOURS_SHORTCUTS, parseHoursForm, trimTime, validateHoliday } from '@/lib/clinic/hours'
import { saveBusinessHours } from '@/lib/clinic/hours-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const spies = vi.hoisted(() => ({ permission: vi.fn(), rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/tenancy/write-org', () => ({
  getOrgForWrite: async () => ({
    org: { id: 'b0000000-0000-4000-8000-00000000000b', country: 'PT', locale: 'pt-PT' },
    refusal: null,
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: spies.permission }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc, from: spies.from }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))

function form(days: Record<number, [boolean, string, string]>): FormData {
  const f = new FormData()
  for (const [d, [open, a, b]] of Object.entries(days)) {
    f.set(`open_${d}`, open ? 'true' : 'false')
    f.set(`opens_${d}`, a)
    f.set(`closes_${d}`, b)
  }
  return f
}

const base = (): Record<number, [boolean, string, string]> => ({
  1: [true, '08:00', '18:00'],
  2: [true, '08:00', '18:00'],
  3: [true, '08:00', '18:00'],
  4: [true, '08:00', '18:00'],
  5: [true, '08:00', '18:00'],
  6: [false, '', ''],
  7: [false, '', ''],
})

describe('parseHoursForm', () => {
  it('aceita os 7 dias; dia fechado vira horários nulos', () => {
    const r = parseHoursForm(form(base()))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.days).toHaveLength(7)
      expect(r.days[0]).toEqual({
        weekday: 1,
        is_open: true,
        opens_at: '08:00',
        closes_at: '18:00',
      })
      expect(r.days[5]).toEqual({ weekday: 6, is_open: false, opens_at: null, closes_at: null })
    }
  })
  it('sábado aberto 09:00-13:00', () => {
    const d = base()
    d[6] = [true, '09:00', '13:00']
    const r = parseHoursForm(form(d))
    expect(r.ok && r.days[5]).toEqual({
      weekday: 6,
      is_open: true,
      opens_at: '09:00',
      closes_at: '13:00',
    })
  })
  it('fim antes do início: erro no dia', () => {
    const d = base()
    d[3] = [true, '18:00', '08:00']
    const r = parseHoursForm(form(d))
    expect(r).toEqual({ ok: false, fieldErrors: { closes_3: 'endBeforeStart' } })
  })
  it('dia aberto sem hora: erro', () => {
    const d = base()
    d[2] = [true, '', '']
    const r = parseHoursForm(form(d))
    expect(!r.ok && r.fieldErrors).toEqual({ opens_2: 'invalidValue', closes_2: 'invalidValue' })
  })
  it('hora fora do formato: erro', () => {
    const d = base()
    d[1] = [true, '25:00', '26:00']
    expect(parseHoursForm(form(d)).ok).toBe(false)
  })
  it('faltando um dia: recusa', () => {
    const d = base()
    delete d[7]
    expect(parseHoursForm(form(d)).ok).toBe(false)
  })
})

describe('trimTime e atalhos', () => {
  it('trimTime tira os segundos', () => {
    expect(trimTime('08:00:00')).toBe('08:00')
    expect(trimTime(null)).toBe('')
  })
  it('atalhos', () => {
    expect(HOURS_SHORTCUTS.map(([a, b]) => `${a}-${b}`)).toEqual([
      '07:00-19:00',
      '08:00-18:00',
      '09:00-18:00',
      '08:00-12:00',
    ])
  })
})

describe('validateHoliday', () => {
  it('aceita 13/06', () => {
    expect(validateHoliday({ name: 'Feriado municipal', month: '6', day: '13' })).toEqual({
      ok: true,
      value: { name: 'Feriado municipal', month: 6, day: 13 },
    })
  })
  it('aceita 29/02', () => {
    expect(validateHoliday({ name: 'X', month: '2', day: '29' }).ok).toBe(true)
  })
  it('recusa 30/02, 31/04, nome vazio e nome de 61 letras', () => {
    expect(validateHoliday({ name: 'X', month: '2', day: '30' })).toMatchObject({
      ok: false,
      fieldErrors: { day: 'invalidDay' },
    })
    expect(validateHoliday({ name: 'X', month: '4', day: '31' }).ok).toBe(false)
    expect(validateHoliday({ name: '  ', month: '4', day: '3' })).toMatchObject({
      ok: false,
      fieldErrors: { name: 'invalidValue' },
    })
    expect(validateHoliday({ name: 'x'.repeat(61), month: '4', day: '3' }).ok).toBe(false)
  })
})

// 1.41-5: os 7 dias saem numa chamada só ao banco (uma transação), não em 7 gravações soltas.
describe('saveBusinessHours (ação)', () => {
  const PREV = { ok: false, error: null, fieldErrors: {} }
  beforeEach(() => {
    vi.resetAllMocks()
    spies.permission.mockResolvedValue({ allowed: true })
    spies.rpc.mockResolvedValue({ data: null, error: null })
  })

  it('manda os 7 dias para public.save_business_hours, na clínica ativa, e não grava dia a dia', async () => {
    const result = await saveBusinessHours(ORG, PREV, form(base()))
    expect(result).toEqual({ ok: true, error: null, fieldErrors: {} })
    expect(spies.permission).toHaveBeenCalledWith('clinic_settings.hours_edit')
    expect(spies.rpc).toHaveBeenCalledTimes(1)
    const [name, args] = spies.rpc.mock.calls[0]
    expect(name).toBe('save_business_hours')
    expect(args.p_org).toBe(ORG)
    expect(args.p_days).toHaveLength(7)
    expect(args.p_days[0]).toEqual({
      weekday: 1,
      is_open: true,
      opens_at: '08:00',
      closes_at: '18:00',
    })
    expect(args.p_days[6]).toEqual({ weekday: 7, is_open: false, opens_at: null, closes_at: null })
    expect(spies.from).not.toHaveBeenCalled()
  })

  it('formulário inválido não chega ao banco', async () => {
    const days = base()
    days[3] = [true, '18:00', '08:00']
    const result = await saveBusinessHours(ORG, PREV, form(days))
    expect(result).toMatchObject({ ok: false, error: 'invalidValue' })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('sem clinic_settings.hours_edit nada é gravado', async () => {
    spies.permission.mockResolvedValue({ allowed: false })
    expect((await saveBusinessHours(ORG, PREV, form(base()))).error).toBe('forbidden')
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['23514', 'new row violates check constraint', 'invalidValue'],
    ['22023', 'invalid_days', 'invalidValue'],
    ['42501', 'forbidden', 'forbidden'],
  ])('erro %s (%s) do banco vira %s', async (code, message, key) => {
    spies.rpc.mockResolvedValue({ data: null, error: { code, message } })
    expect((await saveBusinessHours(ORG, PREV, form(base()))).error).toBe(key)
  })
})
