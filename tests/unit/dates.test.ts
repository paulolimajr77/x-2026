import { afterEach, describe, expect, it } from 'vitest'
import { formatCivilDate, formatInstant, formatRelative, monthNames, todayIn } from '@/lib/dates'
import { formatRateBp } from '@/lib/money'

// Textos exatos do que as telas mostram hoje (mesmas opções de Intl, conferidas em 08/12):
// trocar a chamada pelo preset não pode mudar vírgula, "de", ponto do mês nem ordem dia/mês.

describe('formatCivilDate (dia civil, sempre em UTC)', () => {
  it.each([
    // plano: '08/12/2026' nos dois idiomas; return-view.tsx:196, schedule-section.tsx:20
    ['pt-BR', 'short', '2026-12-08', '08/12/2026'],
    // pt-PT mostra hoje o ano com 2 dígitos (dateStyle 'short'); o exemplo do plano ('08/12/2026')
    // estava errado e vale "nada muda para quem usa" (coordenador, 08/12)
    ['pt-PT', 'short', '2026-12-08', '08/12/26'],
    // plano; components/finance/shared.ts:71
    ['pt-BR', 'dayMonth', '2026-12-08', '08/12'],
    ['pt-PT', 'dayMonth', '2026-12-08', '08/12'],
    // components/finance/shared.ts:77, patient-card.tsx:24
    ['pt-BR', 'dayMonthYear', '2026-12-08', '08/12/2026'],
    ['pt-PT', 'dayMonthYear', '2026-12-08', '08/12/2026'],
    // components/patients/indicators.tsx:43
    ['pt-BR', 'month', '2026-12-08', 'dezembro'],
    ['pt-PT', 'month', '2026-12-08', 'dezembro'],
    // plano (pt-PT); components/sales/summary-cards.tsx:26, finance-view.tsx:142
    ['pt-BR', 'monthYear', '2026-12', 'dezembro de 2026'],
    ['pt-PT', 'monthYear', '2026-12', 'dezembro de 2026'],
    // app/(app)/agenda/page.tsx:70 (a tela põe a maiúscula depois)
    ['pt-BR', 'full', '2026-12-08', 'terça-feira, 8 de dezembro de 2026'],
    ['pt-PT', 'full', '2026-12-08', 'terça-feira, 8 de dezembro de 2026'],
    // components/agenda/schedule-panel/index.tsx:289
    ['pt-BR', 'weekdayDayMonth', '2026-12-08', 'ter., 8 de dez.'],
    ['pt-PT', 'weekdayDayMonth', '2026-12-08', 'terça, 8/12'],
  ] as const)('%s %s: %s -> %s', (locale, preset, day, expected) => {
    expect(formatCivilDate(day, locale, preset)).toBe(expected)
  })

  describe('não pula de dia com o fuso da máquina', () => {
    const originalTz = process.env.TZ
    afterEach(() => {
      if (originalTz === undefined) delete process.env.TZ
      else process.env.TZ = originalTz
    })

    it.each(['America/Sao_Paulo', 'Europe/Lisbon'])('TZ=%s', (tz) => {
      process.env.TZ = tz
      expect(formatCivilDate('2026-01-01', 'pt-BR', 'dayMonthYear')).toBe('01/01/2026')
      expect(formatCivilDate('2026-12-31', 'pt-BR', 'dayMonthYear')).toBe('31/12/2026')
      expect(formatCivilDate('2026-01-01', 'pt-PT', 'short')).toBe('01/01/26')
      expect(formatCivilDate('2026-01', 'pt-BR', 'monthYear')).toBe('janeiro de 2026')
    })
  })
})

describe('formatInstant (instante no fuso da clínica)', () => {
  const at = '2026-12-08T13:05:00Z'
  const zone = { 'pt-BR': 'America/Sao_Paulo', 'pt-PT': 'Europe/Lisbon' } as const

  it.each([
    // plano; app/(app)/pacientes/[id]/page.tsx:101, lib/agenda/status-author.ts:39
    ['pt-BR', 'time', '10:05'],
    ['pt-PT', 'time', '13:05'],
    // app/(app)/pacientes/[id]/page.tsx:106, lib/agenda/changed-price.ts:31
    ['pt-BR', 'dayMonth', '08/12'],
    ['pt-PT', 'dayMonth', '08/12'],
    // app/(app)/pacientes/[id]/page.tsx:111, lib/finance/receipt-format.ts:22
    ['pt-BR', 'dayMonthYear', '08/12/2026'],
    ['pt-PT', 'dayMonthYear', '08/12/2026'],
    // lib/patients/intake-actions.ts:195
    ['pt-BR', 'short', '08/12/2026'],
    ['pt-PT', 'short', '08/12/26'],
    // components/sales/sale-panel.tsx:170, imprimir/page.tsx:83
    ['pt-BR', 'dateTime', '08/12/2026, 10:05'],
    ['pt-PT', 'dateTime', '08/12/26, 13:05'],
    // app/(app)/configuracoes/meu-perfil/page.tsx:70
    ['pt-BR', 'dateTimeMedium', '8 de dez. de 2026, 10:05'],
    ['pt-PT', 'dateTimeMedium', '08/12/2026, 13:05'],
    // mesmas opções de components/agenda/schedule-panel/index.tsx:289, no fuso da clínica
    ['pt-BR', 'weekdayDayMonth', 'ter., 8 de dez.'],
    ['pt-PT', 'weekdayDayMonth', 'terça, 8/12'],
    // app/(app)/pacientes/[id]/page.tsx:437 ("paciente desde")
    ['pt-BR', 'monthYear', 'dezembro de 2026'],
    ['pt-PT', 'monthYear', 'dezembro de 2026'],
    // app/(app)/pacientes/[id]/page.tsx:117 (próximo atendimento)
    ['pt-BR', 'weekdayDayMonthTime', 'ter., 8 de dez., 10:05'],
    ['pt-PT', 'weekdayDayMonthTime', 'terça, 8/12, 13:05'],
    // lib/finance/authorship.ts:70 (com hora; separador ", ")
    ['pt-BR', 'dayMonthTime', '08/12, 10:05'],
    ['pt-PT', 'dayMonthTime', '08/12, 13:05'],
    // components/admin/ClinicsCard.tsx:37 (a tela troca ". de " por "/" depois)
    ['pt-BR', 'monthShortYear', 'dez. de 2026'],
    ['pt-PT', 'monthShortYear', '12/2026'],
  ] as const)('%s %s -> %s', (locale, preset, expected) => {
    expect(formatInstant(at, locale, zone[locale], preset)).toBe(expected)
  })

  it('aceita Date e usa o fuso pedido, não o da máquina', () => {
    expect(formatInstant(new Date(at), 'pt-BR', 'Europe/Lisbon', 'time')).toBe('13:05')
    // meia-noite e cinco: hora em 24h com dois dígitos (status-author.ts usa hourCycle h23)
    expect(formatInstant('2026-12-08T00:05:00Z', 'pt-PT', 'Europe/Lisbon', 'time')).toBe('00:05')
  })

  it('monthShortYear em UTC, como o ClinicsCard', () => {
    expect(formatInstant('2026-12-01T00:00:00Z', 'pt-BR', 'UTC', 'monthShortYear')).toBe(
      'dez. de 2026',
    )
  })

  it('vira o dia conforme o fuso', () => {
    // 01:30 em Lisboa ainda é dia 31 em São Paulo
    const late = '2027-01-01T01:30:00Z'
    expect(formatInstant(late, 'pt-PT', 'Europe/Lisbon', 'dayMonthYear')).toBe('01/01/2027')
    expect(formatInstant(late, 'pt-BR', 'America/Sao_Paulo', 'dayMonthYear')).toBe('31/12/2026')
  })
})

describe('monthNames', () => {
  const long = [
    'janeiro',
    'fevereiro',
    'março',
    'abril',
    'maio',
    'junho',
    'julho',
    'agosto',
    'setembro',
    'outubro',
    'novembro',
    'dezembro',
  ]
  // app/(app)/agenda/page.tsx:60 (a agenda tira o ponto depois), horarios/page.tsx:119
  const short = [
    'jan.',
    'fev.',
    'mar.',
    'abr.',
    'mai.',
    'jun.',
    'jul.',
    'ago.',
    'set.',
    'out.',
    'nov.',
    'dez.',
  ]

  it.each(['pt-BR', 'pt-PT'])('%s long', (locale) => {
    const names = monthNames(locale, 'long')
    expect(names).toHaveLength(12)
    expect(names[0]).toBe('janeiro')
    expect(names).toEqual(long)
  })

  it.each(['pt-BR', 'pt-PT'])('%s short', (locale) => {
    expect(monthNames(locale, 'short')).toEqual(short)
  })
})

describe('formatRateBp', () => {
  it.each([
    // plano; components/settings/services/ServicesView.tsx:112
    ['pt-PT', 2300, '23%'],
    ['pt-PT', 650, '6,5%'],
    ['pt-BR', 2300, '23%'],
    ['pt-BR', 650, '6,5%'],
  ] as const)('%s %i -> %s', (locale, bp, expected) => {
    expect(formatRateBp(bp, locale)).toBe(expected)
  })
})

describe('formatRelative', () => {
  // app/(app)/pacientes/[id]/page.tsx:410 (numeric 'auto'; usado com 'day')
  it.each([
    ['pt-BR', -1, 'day', 'ontem'],
    ['pt-PT', -1, 'day', 'ontem'],
    ['pt-BR', 0, 'day', 'hoje'],
    ['pt-PT', 0, 'day', 'hoje'],
    ['pt-BR', 1, 'day', 'amanhã'],
    ['pt-BR', -3, 'day', 'há 3 dias'],
    ['pt-PT', -3, 'day', 'há 3 dias'],
    ['pt-BR', -2, 'month', 'há 2 meses'],
    ['pt-PT', -1, 'year', 'ano passado'],
  ] as const)('%s %i %s -> %s', (locale, value, unit, expected) => {
    expect(formatRelative(value, unit, locale)).toBe(expected)
  })
})

describe('ano atual da clínica', () => {
  // app/(app)/configuracoes/horarios/page.tsx:34 passa a usar todayIn(tz).slice(0, 4)
  it('31/12 23:30 em São Paulo (já 01/01 em UTC) ainda é 2026, como a chamada antiga com en-CA', () => {
    const now = new Date('2027-01-01T02:30:00Z')
    expect(todayIn('America/Sao_Paulo', now).slice(0, 4)).toBe('2026')
    expect(todayIn('Europe/Lisbon', now).slice(0, 4)).toBe('2027')
  })
})
