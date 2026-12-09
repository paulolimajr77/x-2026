import { describe, expect, it } from 'vitest'
import { PATIENT_FILTERS, listHref, parseListParams, sessionsPercent } from '@/lib/patients/list'

describe('parâmetros da lista de pacientes', () => {
  it('sem nada na URL: busca vazia, "Ativos" e primeira página', () => {
    expect(parseListParams({})).toEqual({ q: '', filter: 'active', page: 1 })
  })

  it('apara a busca e limita a 120 caracteres', () => {
    expect(parseListParams({ q: '  Ana Silva  ' }).q).toBe('Ana Silva')
    expect(parseListParams({ q: 'a'.repeat(200) }).q).toBe('a'.repeat(120))
  })

  it('busca repetida na URL vale como ausente', () => {
    expect(parseListParams({ q: ['Ana', 'Bia'] }).q).toBe('')
  })

  it('conhece os oito filtros', () => {
    expect([...PATIENT_FILTERS].sort()).toEqual([
      'active',
      'inactive',
      'intake_pending',
      'need_return',
      'new_this_month',
      'upcoming',
      'with_appointments',
      'without_appointments',
    ])
    for (const filter of PATIENT_FILTERS) {
      expect(parseListParams({ filtro: filter }).filter).toBe(filter)
    }
  })

  it('aceita o filtro de quem tem marcação nos próximos 30 dias e o leva no link', () => {
    expect(parseListParams({ filtro: 'upcoming' }).filter).toBe('upcoming')
    expect(
      listHref({ q: '', filter: parseListParams({ filtro: 'upcoming' }).filter, page: 1 }),
    ).toBe('/pacientes?filtro=upcoming')
  })

  it('filtro ausente, inválido ou repetido volta a "Ativos"', () => {
    expect(parseListParams({ filtro: 'todos' }).filter).toBe('active')
    expect(parseListParams({ filtro: '' }).filter).toBe('active')
    expect(parseListParams({ filtro: ['inactive', 'active'] }).filter).toBe('active')
  })

  it('página é um inteiro decimal a partir de 1, no máximo 10000', () => {
    expect(parseListParams({ pagina: '2' }).page).toBe(2)
    expect(parseListParams({ pagina: '0003' }).page).toBe(3)
    expect(parseListParams({ pagina: '0' }).page).toBe(1)
    expect(parseListParams({ pagina: '-2' }).page).toBe(1)
    expect(parseListParams({ pagina: '2.5' }).page).toBe(1)
    expect(parseListParams({ pagina: 'abc' }).page).toBe(1)
    expect(parseListParams({ pagina: ' 4 ' }).page).toBe(1)
    expect(parseListParams({ pagina: '10001' }).page).toBe(10000)
    expect(parseListParams({ pagina: ['2'] }).page).toBe(1)
  })
})

describe('link da lista de pacientes', () => {
  it('sem diferença do padrão é só /pacientes', () => {
    expect(listHref({ q: '', filter: 'active', page: 1 })).toBe('/pacientes')
  })

  it('leva só o que difere, na ordem q, filtro, pagina, codificado', () => {
    expect(listHref({ q: 'Ana Silva', filter: 'need_return', page: 3 })).toBe(
      '/pacientes?q=Ana%20Silva&filtro=need_return&pagina=3',
    )
    expect(listHref({ q: '', filter: 'inactive', page: 1 })).toBe('/pacientes?filtro=inactive')
    expect(listHref({ q: '', filter: 'active', page: 2 })).toBe('/pacientes?pagina=2')
  })

  it('codifica o que não é seguro na URL', () => {
    expect(listHref({ q: 'a&b=c', filter: 'active', page: 1 })).toBe('/pacientes?q=a%26b%3Dc')
  })
})

describe('percentual de sessões do pacote', () => {
  it('sem os dois números não há percentual', () => {
    expect(sessionsPercent(null, 5)).toBeNull()
    expect(sessionsPercent(5, null)).toBeNull()
    expect(sessionsPercent(null, null)).toBeNull()
  })

  it('total zero ou negativo não divide', () => {
    expect(sessionsPercent(0, 0)).toBeNull()
    expect(sessionsPercent(2, -5)).toBeNull()
  })

  it('arredonda e fica entre 0 e 100', () => {
    expect(sessionsPercent(5, 5)).toBe(100)
    expect(sessionsPercent(0, 5)).toBe(0)
    expect(sessionsPercent(1, 3)).toBe(33)
    expect(sessionsPercent(2, 3)).toBe(67)
    expect(sessionsPercent(-1, 5)).toBe(0)
    expect(sessionsPercent(9, 5)).toBe(100)
  })
})
