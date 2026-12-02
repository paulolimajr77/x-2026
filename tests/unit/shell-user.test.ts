import { describe, expect, it } from 'vitest'
import { displayName, initials } from '@/lib/display-name'
import { loadClinicCity, loadMyRoleName } from '@/lib/tenancy/shell-data'

describe('nome e iniciais na casca', () => {
  it('usa o full_name dos dados da conta; sem ele, a parte do e-mail antes do "@"', () => {
    expect(displayName({ full_name: '  Paula Lima ' }, 'paula@exemplo.pt')).toBe('Paula Lima')
    expect(displayName({}, 'admin.pt@teste.local')).toBe('admin.pt')
    expect(displayName({ full_name: '   ' }, 'admin.pt@teste.local')).toBe('admin.pt')
    expect(displayName({ full_name: 42 }, 'admin.pt@teste.local')).toBe('admin.pt')
    expect(displayName(undefined, undefined)).toBe('')
  })

  it('iniciais: sigla no começo vale; senão primeira e última palavra', () => {
    expect(initials('GO4 Clínica')).toBe('GO')
    expect(initials('Paula Lima')).toBe('PL')
    expect(initials('Maria da Conceição Souza')).toBe('MS')
    expect(initials('admin.pt')).toBe('AP')
    expect(initials('Fisio')).toBe('FI')
    expect(initials('  ')).toBe('')
  })
})

type Call = { table: string; select: string; filters: [string, unknown][] }

/** Banco de mentira que só anota o que foi pedido. */
function fakeDb(row: unknown) {
  const calls: Call[] = []
  const db = {
    from(table: string) {
      const call: Call = { table, select: '', filters: [] }
      calls.push(call)
      const query = {
        select(columns: string) {
          call.select = columns
          return query
        },
        eq(column: string, value: unknown) {
          call.filters.push([column, value])
          return query
        },
        maybeSingle: async () => ({ data: row, error: null }),
      }
      return query
    },
  }
  return { db: db as never, calls }
}

describe('leituras da casca (sempre presas à clínica ativa)', () => {
  it('o perfil é o do PRÓPRIO vínculo ativo na clínica pedida', async () => {
    const { db, calls } = fakeDb({ roles: { name: 'Profissional' } })
    expect(await loadMyRoleName(db, 'org-a', 'user-1')).toBe('Profissional')
    expect(calls).toHaveLength(1)
    expect(calls[0].table).toBe('memberships')
    expect(calls[0].filters).toEqual([
      ['organization_id', 'org-a'],
      ['user_id', 'user-1'],
      ['status', 'active'],
    ])
  })

  it('sem vínculo ou sem perfil: nome do perfil vazio', async () => {
    expect(await loadMyRoleName(fakeDb(null).db, 'org-a', 'user-1')).toBe('')
    expect(await loadMyRoleName(fakeDb({ roles: null }).db, 'org-a', 'user-1')).toBe('')
  })

  it('a cidade vem dos dados da clínica pedida', async () => {
    const { db, calls } = fakeDb({ city: ' Lisboa ' })
    expect(await loadClinicCity(db, 'org-a')).toBe('Lisboa')
    expect(calls[0]).toMatchObject({
      table: 'clinic_profiles',
      filters: [['organization_id', 'org-a']],
    })
    expect(await loadClinicCity(fakeDb(null).db, 'org-a')).toBeNull()
  })
})
