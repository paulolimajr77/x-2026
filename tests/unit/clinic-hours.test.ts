// Leitura e validação do formulário de horários (tarefa 1.3).
import { describe, expect, it } from 'vitest'
import { HOURS_SHORTCUTS, parseHoursForm, trimTime, validateHoliday } from '@/lib/clinic/hours'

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
