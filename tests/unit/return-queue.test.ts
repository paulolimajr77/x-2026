import { describe, expect, it } from 'vitest'
import {
  clearReturnFiltersHref,
  contactLabel,
  filterReturnRows,
  groupReturnRows,
  hasReturnFilters,
  isValidNextContact,
  matchesReturnQuery,
  parseReturnParams,
  returnHref,
  RETURN_CHIPS,
  endedServiceId,
} from '@/lib/patients/return-queue'

const UUID_V4 = 'a0000000-0000-4000-8000-00000000000a'
const UUID_V4_MAIUSCULO = 'A0000000-0000-4000-8000-00000000000A'

describe('parseReturnParams', () => {
  it('sem nada na URL cai no padrão', () => {
    expect(parseReturnParams({})).toEqual({
      view: 'queue',
      chip: 'queue',
      q: '',
      professional: null,
      page: 1,
    })
  })

  it('aceita os valores válidos', () => {
    expect(
      parseReturnParams({ view: 'board', chip: '90_plus', q: '  Ana  ', professional: UUID_V4 }),
    ).toEqual({ view: 'board', chip: '90_plus', q: 'Ana', professional: UUID_V4, page: 1 })
  })

  it('valor repetido (array) cai no padrão de cada campo', () => {
    expect(
      parseReturnParams({
        view: ['board', 'queue'],
        chip: ['90_plus', '0_30'],
        q: ['ana', 'beto'],
        professional: [UUID_V4, UUID_V4],
      }),
    ).toEqual({ view: 'queue', chip: 'queue', q: '', professional: null, page: 1 })
  })

  it('valor vazio ou desconhecido cai no padrão', () => {
    expect(parseReturnParams({ view: '', chip: '', q: '', professional: '' })).toEqual({
      view: 'queue',
      chip: 'queue',
      q: '',
      professional: null,
      page: 1,
    })
    expect(parseReturnParams({ view: 'tabela', chip: 'todos' })).toMatchObject({
      view: 'queue',
      chip: 'queue',
    })
  })

  it('a busca é cortada em 80 caracteres depois do trim', () => {
    const longa = `  ${'a'.repeat(200)}  `
    expect(parseReturnParams({ q: longa }).q).toBe('a'.repeat(80))
  })

  it('o profissional só vale como UUID v1–v5 e volta em minúsculas', () => {
    expect(parseReturnParams({ professional: UUID_V4_MAIUSCULO }).professional).toBe(UUID_V4)
    expect(
      parseReturnParams({ professional: 'a0000000-0000-5000-8000-00000000000a' }).professional,
    ).toBe('a0000000-0000-5000-8000-00000000000a')
    expect(parseReturnParams({ professional: 'nao-e-uuid' }).professional).toBeNull()
    // Versão 6 não é aceita.
    expect(
      parseReturnParams({ professional: 'a0000000-0000-6000-8000-00000000000a' }).professional,
    ).toBeNull()
    // Sem o 8/9/a/b na variante não é UUID.
    expect(
      parseReturnParams({ professional: 'a0000000-0000-4000-7000-00000000000a' }).professional,
    ).toBeNull()
  })

  it('a página vem da URL e só vale como inteiro positivo', () => {
    expect(parseReturnParams({ pagina: '3' }).page).toBe(3)
    for (const pagina of ['0', '-1', '1.5', 'abc', '', ['2', '3']]) {
      expect(parseReturnParams({ pagina }).page, String(pagina)).toBe(1)
    }
  })

  it('a página absurda é limitada ao teto', () => {
    expect(parseReturnParams({ pagina: '999999999999999999999' }).page).toBe(10000)
  })

  it('o chip de pacote terminado é um valor válido', () => {
    expect(parseReturnParams({ chip: 'ended_package' }).chip).toBe('ended_package')
  })
})

describe('groupReturnRows', () => {
  const rows = [
    { id: '1', has_future_appointment: true, nextContactOn: null },
    { id: '2', has_future_appointment: false, nextContactOn: null },
    { id: '3', has_future_appointment: true, nextContactOn: '2026-12-20' },
    { id: '4', has_future_appointment: false, nextContactOn: '2026-12-20' },
    { id: '5', has_future_appointment: false, nextContactOn: null },
  ]

  it('separa em três grupos mantendo a ordem recebida', () => {
    const groups = groupReturnRows(rows)
    expect(groups.scheduled.map((r) => r.id)).toEqual(['1', '3'])
    expect(groups.withNext.map((r) => r.id)).toEqual(['4'])
    expect(groups.noNext.map((r) => r.id)).toEqual(['2', '5'])
  })

  it('quem já tem atendimento marcado fica só no primeiro grupo, mesmo com retorno marcado', () => {
    const groups = groupReturnRows(rows)
    expect(groups.withNext.some((r) => r.has_future_appointment)).toBe(false)
  })

  it('lista vazia devolve três grupos vazios', () => {
    expect(groupReturnRows([])).toEqual({ scheduled: [], withNext: [], noNext: [] })
  })

  it('não mexe na lista original', () => {
    groupReturnRows(rows)
    expect(rows.map((r) => r.id)).toEqual(['1', '2', '3', '4', '5'])
  })
})

describe('matchesReturnQuery', () => {
  it('busca vazia acha todos', () => {
    expect(matchesReturnQuery({ name: 'Ana Silva', phoneDigits: null }, '')).toBe(true)
  })
  it('acha o nome sem acento e sem diferença de maiúsculas', () => {
    expect(matchesReturnQuery({ name: 'João Conceição', phoneDigits: null }, 'joao conc')).toBe(
      true,
    )
    expect(matchesReturnQuery({ name: 'João Conceição', phoneDigits: null }, 'maria')).toBe(false)
  })
  it('acha o telefone por dígitos, com ou sem máscara', () => {
    const row = { name: 'Ana', phoneDigits: '351912000117' }
    expect(matchesReturnQuery(row, '912 000 117')).toBe(true)
    expect(matchesReturnQuery(row, '(912) 000-117')).toBe(true)
    expect(matchesReturnQuery(row, '912000999')).toBe(false)
  })
  it('telefone não casa quando o paciente não tem telefone', () => {
    expect(matchesReturnQuery({ name: 'Ana', phoneDigits: null }, '912')).toBe(false)
  })
  it('busca só de números não casa com o nome', () => {
    expect(matchesReturnQuery({ name: 'Ana 912', phoneDigits: null }, '912')).toBe(false)
  })
})

describe('returnHref', () => {
  const base = { view: 'queue', chip: 'queue', q: '', professional: null, page: 1 } as const
  it('sem nada além do padrão é só o caminho da página', () => {
    expect(returnHref(base, {})).toBe('/pacientes/retorno')
  })
  it('leva só o que difere do padrão, na ordem view, chip, q, professional, pagina', () => {
    expect(returnHref(base, { view: 'board', chip: '0_30', q: 'ana', professional: UUID_V4 })).toBe(
      `/pacientes/retorno?view=board&chip=0_30&q=ana&professional=${UUID_V4}`,
    )
    expect(returnHref({ ...base, page: 3 }, {})).toBe('/pacientes/retorno?pagina=3')
  })
  it('a busca com acento e espaço é codificada', () => {
    expect(returnHref(base, { q: 'joão silva' })).toBe('/pacientes/retorno?q=jo%C3%A3o+silva')
  })
  it('trocar um campo preserva os outros', () => {
    expect(returnHref({ ...base, chip: '60_90', q: 'ana' }, { view: 'board' })).toBe(
      '/pacientes/retorno?view=board&chip=60_90&q=ana',
    )
  })
  it('trocar filtro, busca ou profissional volta à primeira página', () => {
    expect(returnHref({ ...base, page: 4 }, { chip: '0_30' })).toBe('/pacientes/retorno?chip=0_30')
    expect(returnHref({ ...base, page: 4 }, { q: 'ana' })).toBe('/pacientes/retorno?q=ana')
    expect(returnHref({ ...base, page: 4 }, { professional: UUID_V4 })).toBe(
      `/pacientes/retorno?professional=${UUID_V4}`,
    )
  })
})

describe('clearReturnFiltersHref', () => {
  it('limpa faixa, busca e profissional e mantém a vista', () => {
    expect(
      clearReturnFiltersHref({
        view: 'board',
        chip: '0_30',
        q: 'ana',
        professional: UUID_V4,
        page: 4,
      }),
    ).toBe('/pacientes/retorno?view=board')
  })
  it('na vista Fila volta ao caminho puro', () => {
    expect(
      clearReturnFiltersHref({
        view: 'queue',
        chip: '90_plus',
        q: '',
        professional: null,
        page: 1,
      }),
    ).toBe('/pacientes/retorno')
  })
})

describe('hasReturnFilters', () => {
  it('só o padrão não conta como filtro', () => {
    expect(
      hasReturnFilters({
        view: 'board',
        chip: 'queue',
        q: '',
        professional: null,
        page: 1,
      }),
    ).toBe(false)
  })
  it('faixa, busca ou profissional contam', () => {
    expect(
      hasReturnFilters({ view: 'queue', chip: '0_30', q: '', professional: null, page: 1 }),
    ).toBe(true)
    expect(
      hasReturnFilters({ view: 'queue', chip: 'queue', q: 'a', professional: null, page: 1 }),
    ).toBe(true)
    expect(
      hasReturnFilters({ view: 'queue', chip: 'queue', q: '', professional: UUID_V4, page: 1 }),
    ).toBe(true)
  })
  it('a página sozinha não conta como filtro', () => {
    expect(
      hasReturnFilters({ view: 'queue', chip: 'queue', q: '', professional: null, page: 3 }),
    ).toBe(false)
  })
})

describe('filterReturnRows', () => {
  const rows = [
    { id: 'a', bucket: '90_plus' as const, endedPackageService: null },
    { id: 'b', bucket: '60_90' as const, endedPackageService: null },
    { id: 'c', bucket: '30_60' as const, endedPackageService: null },
    { id: 'd', bucket: '0_30' as const, endedPackageService: null },
    { id: 'e', bucket: 'inactive' as const, endedPackageService: null },
    { id: 'f', bucket: null, endedPackageService: null },
  ]

  it('queue é 60_90 mais 90_plus, na ordem recebida', () => {
    expect(filterReturnRows(rows, 'queue').map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('as fronteiras 59/89/90 caem nas faixas certas', () => {
    const fronts = [
      { id: 'd59', bucket: '30_60' as const, endedPackageService: null },
      { id: 'd60', bucket: '60_90' as const, endedPackageService: null },
      { id: 'd89', bucket: '60_90' as const, endedPackageService: null },
      { id: 'd90', bucket: '90_plus' as const, endedPackageService: null },
    ]
    expect(filterReturnRows(fronts, 'queue').map((r) => r.id)).toEqual(['d60', 'd89', 'd90'])
    expect(filterReturnRows(fronts, '30_60').map((r) => r.id)).toEqual(['d59'])
    expect(filterReturnRows(fronts, '90_plus').map((r) => r.id)).toEqual(['d90'])
  })

  it('cada outro chip é a própria faixa', () => {
    expect(filterReturnRows(rows, '90_plus').map((r) => r.id)).toEqual(['a'])
    expect(filterReturnRows(rows, '30_60').map((r) => r.id)).toEqual(['c'])
    expect(filterReturnRows(rows, '0_30').map((r) => r.id)).toEqual(['d'])
    expect(filterReturnRows(rows, 'inactive').map((r) => r.id)).toEqual(['e'])
  })

  it('sem faixa nunca entra, nem na fila', () => {
    expect(filterReturnRows(rows, 'queue').some((r) => r.id === 'f')).toBe(false)
    expect(filterReturnRows([{ bucket: null, endedPackageService: null }], 'queue')).toEqual([])
  })

  it('o chip de pacote terminado é quem tem serviço de pacote encerrado', () => {
    const withPackages = [
      { id: 'a', bucket: '90_plus' as const, endedPackageService: 'Fisioterapia' },
      { id: 'b', bucket: '60_90' as const, endedPackageService: null },
      { id: 'c', bucket: '0_30' as const, endedPackageService: 'Pilates' },
      { id: 'd', bucket: 'inactive' as const, endedPackageService: null },
    ]
    expect(filterReturnRows(withPackages, 'ended_package').map((r) => r.id)).toEqual(['a', 'c'])
  })
})

describe('RETURN_CHIPS', () => {
  it('traz o chip do pacote terminado e mantém a ordem da tela', () => {
    expect(RETURN_CHIPS).toEqual([
      'queue',
      'ended_package',
      '90_plus',
      '60_90',
      '30_60',
      '0_30',
      'inactive',
    ])
  })
})

describe('contactLabel', () => {
  const TZ = 'Europe/Lisbon'

  it('sem contato', () => {
    expect(contactLabel(null, new Date('2026-07-15T10:00:00Z'), TZ)).toEqual({ kind: 'none' })
  })

  it('contato hoje no fuso da clínica', () => {
    const now = new Date('2026-07-15T10:00:00Z')
    expect(contactLabel('2026-07-15T08:00:00Z', now, TZ)).toEqual({ kind: 'today' })
  })

  it('23:30 de ontem em Lisboa é 1 dia, mesmo com o mesmo dia em UTC', () => {
    // Agora: 23:45 UTC de 14/07 = 00:45 de 15/07 em Lisboa (verão, UTC+1).
    const now = new Date('2026-07-14T23:45:00Z')
    // Contato: 22:30 UTC de 14/07 = 23:30 de 14/07 em Lisboa. Em UTC, o mesmo dia de `now`.
    expect(contactLabel('2026-07-14T22:30:00Z', now, TZ)).toEqual({ kind: 'days', days: 1 })
  })

  it('conta dias civis, não horas', () => {
    const now = new Date('2026-07-15T00:30:00Z')
    expect(contactLabel('2026-07-10T23:50:00Z', now, TZ)).toEqual({ kind: 'days', days: 4 })
  })

  it('data inválida vira sem contato', () => {
    expect(contactLabel('nao-e-data', new Date('2026-07-15T10:00:00Z'), TZ)).toEqual({
      kind: 'none',
    })
  })
})

describe('isValidNextContact', () => {
  const HOJE = '2027-03-10'

  it('formato AAAA-MM-DD, data real e hoje ou depois', () => {
    expect(isValidNextContact('2027-03-10', HOJE)).toBe(true)
    expect(isValidNextContact('2027-03-11', HOJE)).toBe(true)
    expect(isValidNextContact('2028-02-29', HOJE)).toBe(true)
  })

  it('recusa o passado', () => {
    expect(isValidNextContact('2027-03-09', HOJE)).toBe(false)
  })

  it('recusa data que não existe no calendário', () => {
    expect(isValidNextContact('2027-02-31', HOJE)).toBe(false)
    expect(isValidNextContact('2027-02-29', HOJE)).toBe(false)
    expect(isValidNextContact('2027-13-01', HOJE)).toBe(false)
    expect(isValidNextContact('2027-04-31', HOJE)).toBe(false)
  })

  it('recusa formato errado ou vazio', () => {
    expect(isValidNextContact('', HOJE)).toBe(false)
    expect(isValidNextContact('10/03/2027', HOJE)).toBe(false)
    expect(isValidNextContact('2027-3-10', HOJE)).toBe(false)
    expect(isValidNextContact('2027-03-10T00:00:00Z', HOJE)).toBe(false)
  })
})

describe('endedServiceId — o serviço do pacote terminado, para a Nova venda', () => {
  const sales = [
    { patient_id: 'p1', service_id: 's-pilates', services: { name: 'Pilates' } },
    { patient_id: 'p1', service_id: 's-fisio', services: { name: 'Fisioterapia' } },
    { patient_id: 'p2', service_id: 's-outro', services: { name: 'Fisioterapia' } },
  ]

  it('acha pelo paciente e pelo nome do serviço', () => {
    expect(endedServiceId(sales, 'p1', 'Fisioterapia')).toBe('s-fisio')
    expect(endedServiceId(sales, 'p2', 'Fisioterapia')).toBe('s-outro')
  })

  it('sem venda correspondente fica sem serviço escolhido', () => {
    expect(endedServiceId(sales, 'p3', 'Fisioterapia')).toBeNull()
    expect(endedServiceId(sales, 'p1', null)).toBeNull()
  })
})
