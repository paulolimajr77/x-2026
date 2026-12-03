import { describe, expect, it } from 'vitest'
import {
  agendaHref,
  clockTime,
  collectPages,
  effectiveView,
  gridBounds,
  monthShift,
  occupancy,
  periodTitle,
  professionalOptions,
  readAgendaQuery,
  shiftAnchor,
  shortName,
  visibleDays,
} from '@/lib/agenda/view'

const TODAY = '2027-03-10'

describe('readAgendaQuery', () => {
  it('sem parâmetros: hoje, sem visão escolhida e o mês de hoje', () => {
    expect(readAgendaQuery({}, TODAY)).toEqual({ view: null, anchor: TODAY, month: '2027-03' })
  })

  it('lê visão, dia e mês do mini-calendário', () => {
    expect(readAgendaQuery({ v: 'rooms', d: '2027-04-01', m: '2027-06' }, TODAY)).toEqual({
      view: 'rooms',
      anchor: '2027-04-01',
      month: '2027-06',
    })
  })

  it('ignora o que não é válido', () => {
    expect(readAgendaQuery({ v: 'year', d: '2027-02-30', m: '2027-13' }, TODAY)).toEqual({
      view: null,
      anchor: TODAY,
      month: '2027-03',
    })
    expect(readAgendaQuery({ v: ['day'], d: '9999-12-31' }, TODAY).anchor).toBe(TODAY)
  })
})

describe('shiftAnchor', () => {
  it.each([
    ['day', '2027-03-11'],
    ['rooms', '2027-03-11'],
    ['three_days', '2027-03-13'],
    ['week', '2027-03-17'],
    ['month', '2027-04-01'],
  ] as const)('%s avança um período', (view, next) => {
    expect(shiftAnchor(view, TODAY, 1)).toBe(next)
  })

  it('volta um período, atravessando o ano', () => {
    expect(shiftAnchor('month', '2027-01-31', -1)).toBe('2026-12-01')
    expect(shiftAnchor('week', '2027-01-03', -1)).toBe('2026-12-27')
  })

  it('monthShift muda só o mês', () => {
    expect(monthShift('2027-01', -1)).toBe('2026-12')
    expect(monthShift('2027-12', 1)).toBe('2028-01')
  })
})

describe('effectiveView', () => {
  it('automática: dia abaixo de 768 px, semana a partir daí', () => {
    expect(effectiveView(null, false)).toBe('day')
    expect(effectiveView(null, true)).toBe('week')
  })
  it('escolhida vale em qualquer largura', () => {
    expect(effectiveView('month', false)).toBe('month')
  })
})

const HOURS = [
  { weekday: 1, is_open: true, opens_at: '09:00:00', closes_at: '18:00:00' },
  { weekday: 2, is_open: true, opens_at: '08:30:00', closes_at: '17:00:00' },
  { weekday: 6, is_open: false, opens_at: '06:00:00', closes_at: '23:00:00' },
]

describe('gridBounds', () => {
  it('do menor início ao maior fim dos dias abertos, de 30 em 30 minutos', () => {
    expect(gridBounds(HOURS, [])).toEqual({ startMin: 510, endMin: 1080 })
  })
  it('sem horário: 08 às 18', () => {
    expect(gridBounds([], [])).toEqual({ startMin: 480, endMin: 1080 })
  })
  it('estica para caber atendimento fora do expediente, sem passar do dia', () => {
    expect(gridBounds(HOURS, [{ startMin: 435, endMin: 480 }])).toEqual({
      startMin: 420,
      endMin: 1080,
    })
    expect(gridBounds(HOURS, [{ startMin: 1400, endMin: 1500 }])).toEqual({
      startMin: 510,
      endMin: 1440,
    })
  })
})

describe('visibleDays', () => {
  const days = [
    { date: '2027-03-12', closed: false },
    { date: '2027-03-13', closed: true },
    { date: '2027-03-14', closed: true },
  ]
  it('semana e 3 dias escondem dia fechado sem atendimento', () => {
    expect(visibleDays('week', days, new Set(['2027-03-14']))).toEqual([days[0], days[2]])
    expect(visibleDays('three_days', days, new Set())).toEqual([days[0]])
  })
  it('tudo fechado: mostra os dias mesmo assim', () => {
    expect(visibleDays('three_days', days.slice(1), new Set())).toEqual(days.slice(1))
  })
  it('dia, salas e mês não escondem', () => {
    expect(visibleDays('day', days.slice(1, 2), new Set())).toHaveLength(1)
    expect(visibleDays('month', days, new Set())).toHaveLength(3)
  })
})

describe('professionalOptions', () => {
  const row = (user_id: string, collaborator_type: string, status: string) => ({
    user_id,
    display_name: `Nome ${user_id}`,
    collaborator_type,
    agenda_color: 'blue',
    status,
  })
  const directory = [
    row('ativo', 'health_professional', 'active'),
    row('inativo', 'health_professional', 'inactive'),
    row('inativo-com', 'health_professional', 'inactive'),
    row('convidado', 'health_professional', 'invited'),
    row('admin', 'administrative', 'active'),
  ]
  const ids = (list: { id: string }[]) => list.map((p) => p.id)

  it('profissionais de saúde ativos e os que têm atendimento no período', () => {
    expect(
      ids(professionalOptions(directory, ['inativo-com'], { scope: 'team', userId: 'x' }, '?')),
    ).toEqual(['ativo', 'inativo-com'])
  })
  it('quem não está no diretório mas tem atendimento entra com o nome genérico', () => {
    const list = professionalOptions(directory, ['sumiu'], { scope: 'team', userId: 'x' }, 'Outro')
    expect(list.at(-1)).toMatchObject({ id: 'sumiu', name: 'Outro' })
  })
  it('alcance "só os meus": só o próprio', () => {
    expect(ids(professionalOptions(directory, [], { scope: 'own', userId: 'ativo' }, '?'))).toEqual(
      ['ativo'],
    )
    expect(professionalOptions(directory, [], { scope: 'own', userId: 'admin' }, '?')).toEqual([])
  })
  it('a cor é a do vínculo', () => {
    expect(professionalOptions(directory, [], { scope: 'team', userId: 'x' }, '?')[0].color).toBe(
      '#2563C9',
    )
  })
})

describe('shortName', () => {
  it('primeiro nome, sem o título', () => {
    expect(shortName('Dr. Paulo Lima')).toBe('Paulo')
    expect(shortName('Dra. Inês')).toBe('Inês')
    expect(shortName('Rita Almeida')).toBe('Rita')
    expect(shortName('Dr.')).toBe('Dr.')
  })
})

describe('occupancy', () => {
  it('minutos marcados sobre o expediente de quem aparece, em %', () => {
    expect(occupancy(270, 540, 1)).toBe(50)
    expect(occupancy(270, 540, 2)).toBe(25)
  })
  it('nunca passa de 100 nem divide por zero', () => {
    expect(occupancy(900, 540, 1)).toBe(100)
    expect(occupancy(60, 0, 1)).toBe(100)
    expect(occupancy(0, 0, 0)).toBe(0)
  })
})

describe('collectPages', () => {
  it('pede páginas até vir uma incompleta', async () => {
    const asked: [number, number][] = []
    const all = Array.from({ length: 5 }, (_, i) => i)
    const rows = await collectPages(async (from, to) => {
      asked.push([from, to])
      return all.slice(from, to + 1)
    }, 2)
    expect(rows).toEqual(all)
    expect(asked).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ])
  })
})

describe('periodTitle', () => {
  const names = {
    weekdays: ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'],
    monthsShort: 'jan fev mar abr mai jun jul ago set out nov dez'.split(' '),
    monthsLong: 'Jan Fev Mar Abr Mai Jun Jul Ago Set Out Nov Dezembro'.split(' '),
  }
  const title = (view: 'day' | 'week' | 'month' | 'rooms', days: string[]) =>
    periodTitle(view, days, days[0], names)

  it('dia e salas: dia da semana, dia e mês', () => {
    expect(title('day', ['2026-12-15'])).toBe('Ter, 15 dez')
    expect(title('rooms', ['2026-12-15'])).toBe('Ter, 15 dez')
  })
  it('intervalo no mesmo mês e atravessando o mês', () => {
    expect(title('week', ['2026-12-14', '2026-12-18'])).toBe('14 – 18 dez')
    expect(title('week', ['2026-11-30', '2026-12-04'])).toBe('30 nov – 4 dez')
  })
  it('mês: o da data âncora, não o da primeira célula', () => {
    expect(periodTitle('month', ['2026-11-30', '2027-01-10'], '2026-12-15', names)).toBe(
      'Dezembro 2026',
    )
  })
})

describe('agendaHref e clockTime', () => {
  it('monta o endereço; o mês só entra quando difere do da data', () => {
    expect(agendaHref('week', '2027-03-10')).toBe('/agenda?v=week&d=2027-03-10')
    expect(agendaHref(null, '2027-03-10', '2027-03')).toBe('/agenda?d=2027-03-10')
    expect(agendaHref('day', '2027-03-10', '2027-04')).toBe('/agenda?v=day&d=2027-03-10&m=2027-04')
  })
  it('hora do relógio', () => {
    expect(clockTime(0)).toBe('00:00')
    expect(clockTime(570)).toBe('09:30')
    expect(clockTime(1440)).toBe('00:00')
  })
})
