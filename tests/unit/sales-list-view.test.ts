import { describe, expect, it } from 'vitest'
import {
  canShiftMonth,
  filterSales,
  isSalesMonth,
  monthBounds,
  parseSalesParams,
  salesHref,
  shiftMonth,
  splitByKind,
} from '@/lib/sales/list-view'

const TODAY = '2027-03-15'

describe('parseSalesParams', () => {
  it('sem parâmetros usa o mês de hoje, tudo, canceladas incluídas e sem busca', () => {
    expect(parseSalesParams({}, TODAY)).toEqual({
      month: '2027-03',
      kind: 'all',
      card: 'sold',
      q: '',
    })
  })

  it('lê mês, tipo, cartão e busca válidos', () => {
    expect(
      parseSalesParams(
        { mes: '2026-12', tipo: 'plan', cartao: 'unscheduled', q: '  Ana  ' },
        TODAY,
      ),
    ).toEqual({ month: '2026-12', kind: 'plan', card: 'unscheduled', q: 'Ana' })
  })

  it('mês impossível ou malformado cai no mês de hoje', () => {
    for (const mes of ['2026-13', '2026-00', 'abc', '2026-1', '1999-12', '2101-01', '']) {
      expect(parseSalesParams({ mes }, TODAY).month, mes).toBe('2027-03')
    }
  })

  it('valor repetido na URL cai no padrão', () => {
    expect(
      parseSalesParams(
        { mes: ['2026-12', '2026-11'], tipo: ['plan', 'package'], cartao: ['paid'], q: ['a', 'b'] },
        TODAY,
      ),
    ).toEqual({ month: '2027-03', kind: 'all', card: 'sold', q: '' })
  })

  it('tipo e cartão desconhecidos caem no padrão', () => {
    expect(parseSalesParams({ tipo: 'servico', cartao: 'tudo' }, TODAY)).toEqual({
      month: '2027-03',
      kind: 'all',
      card: 'sold',
      q: '',
    })
  })

  it('busca de 200 letras é cortada em 80', () => {
    const q = parseSalesParams({ q: 'a'.repeat(200) }, TODAY).q
    expect(q).toHaveLength(80)
    expect(q).toBe('a'.repeat(80))
  })
})

describe('isSalesMonth', () => {
  it('aceita janeiro a dezembro entre 2000 e 2100', () => {
    expect(isSalesMonth('2000-01')).toBe(true)
    expect(isSalesMonth('2100-12')).toBe(true)
    expect(isSalesMonth('2027-06')).toBe(true)
  })

  it('recusa o resto', () => {
    expect(isSalesMonth('2026-13')).toBe(false)
    expect(isSalesMonth('2026-00')).toBe(false)
    expect(isSalesMonth('2101-01')).toBe(false)
    expect(isSalesMonth('2026-3')).toBe(false)
    expect(isSalesMonth(202601)).toBe(false)
    expect(isSalesMonth(['2026-01'])).toBe(false)
    expect(isSalesMonth(undefined)).toBe(false)
  })
})

describe('monthBounds', () => {
  it('devolve o primeiro dia e o primeiro dia do mês seguinte', () => {
    expect(monthBounds('2027-03')).toEqual({ first: '2027-03-01', next: '2027-04-01' })
  })

  it('dezembro vira janeiro do ano seguinte', () => {
    expect(monthBounds('2026-12')).toEqual({ first: '2026-12-01', next: '2027-01-01' })
  })
})

describe('shiftMonth', () => {
  it('anda para trás e para a frente dentro do ano', () => {
    expect(shiftMonth('2027-03', 1)).toBe('2027-04')
    expect(shiftMonth('2027-03', -1)).toBe('2027-02')
    expect(shiftMonth('2027-03', 0)).toBe('2027-03')
  })

  it('atravessa o ano nos dois sentidos', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2027-01', -13)).toBe('2025-12')
    expect(shiftMonth('2027-11', 14)).toBe('2029-01')
  })
})

type Row = {
  id: string
  status: 'cancelled' | 'paid' | 'open'
  unscheduled: number
  kind: 'package' | 'plan'
}
const row = (
  id: string,
  status: Row['status'],
  unscheduled = 0,
  kind: Row['kind'] = 'package',
): Row => ({ id, status, unscheduled, kind })

const ROWS: Row[] = [
  row('a', 'open', 2),
  row('b', 'cancelled', 3),
  row('c', 'paid', 0, 'plan'),
  row('d', 'open', 0),
  row('e', 'paid', 1),
]

describe('filterSales', () => {
  it('"vendido" mostra todas, inclusive as canceladas', () => {
    expect(filterSales(ROWS, 'sold').map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('"em aberto" só as abertas', () => {
    expect(filterSales(ROWS, 'open').map((r) => r.id)).toEqual(['a', 'd'])
  })

  it('"pagas" só as pagas', () => {
    expect(filterSales(ROWS, 'paid').map((r) => r.id)).toEqual(['c', 'e'])
  })

  it('"sem agendar" só as não canceladas com sessão por marcar', () => {
    expect(filterSales(ROWS, 'unscheduled').map((r) => r.id)).toEqual(['a', 'e'])
  })

  it('mantém a ordem recebida', () => {
    const reversed = [...ROWS].reverse()
    expect(filterSales(reversed, 'sold').map((r) => r.id)).toEqual(['e', 'd', 'c', 'b', 'a'])
  })
})

describe('splitByKind', () => {
  it('separa pacotes e planos sem trocar a ordem', () => {
    expect(splitByKind(ROWS)).toEqual({
      packages: [ROWS[0], ROWS[1], ROWS[3], ROWS[4]],
      plans: [ROWS[2]],
    })
  })

  it('lista vazia devolve as duas abas vazias', () => {
    expect(splitByKind([] as Row[])).toEqual({ packages: [], plans: [] })
  })
})

describe('salesHref', () => {
  it('sem nada fora do padrão leva só o mês', () => {
    expect(salesHref({ month: '2027-03', kind: 'all', card: 'sold', q: '' })).toBe(
      '/vendas?mes=2027-03',
    )
  })

  it('leva todos os parâmetros preenchidos', () => {
    expect(salesHref({ month: '2026-12', kind: 'package', card: 'open', q: 'Ana Maria' })).toBe(
      '/vendas?mes=2026-12&cartao=open&tipo=package&q=Ana%20Maria',
    )
  })
})

describe('busca limpa', () => {
  it('tira caractere de controle e byte nulo, que o banco recusaria', () => {
    expect(
      parseSalesParams({ q: `a${String.fromCharCode(0)}b${String.fromCharCode(7)}c` }, TODAY).q,
    ).toBe('abc')
  })

  it('corta em 80 caracteres sem partir um par substituto nem deixar metade solta', () => {
    const q = parseSalesParams({ q: String.fromCodePoint(0x1f600).repeat(100) }, TODAY).q
    expect(Array.from(q)).toHaveLength(80)
    expect(q.isWellFormed()).toBe(true)
    expect(parseSalesParams({ q: `${String.fromCharCode(0xd800)}x` }, TODAY).q).toBe('x')
  })
})

describe('canShiftMonth', () => {
  it('não deixa a seta sair do intervalo de 2000 a 2100', () => {
    expect(canShiftMonth('2100-12', 1)).toBe(false)
    expect(canShiftMonth('2000-01', -1)).toBe(false)
    expect(canShiftMonth('2100-12', -1)).toBe(true)
    expect(canShiftMonth('2000-01', 1)).toBe(true)
    expect(canShiftMonth('2027-03', 1)).toBe(true)
  })
})
