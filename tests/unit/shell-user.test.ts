import { afterEach, describe, expect, it, vi } from 'vitest'
import { displayName, initials } from '@/lib/display-name'
import { loadClinicCity, loadMyProfileName, loadMyRoleName } from '@/lib/tenancy/shell-data'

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

  it('o nome é o da própria pessoa: o preferido, senão o completo', async () => {
    const { db, calls } = fakeDb({ preferred_name: ' Jô ', full_name: 'Joana Silva' })
    expect(await loadMyProfileName(db, 'org-a', 'user-1')).toBe('Jô')
    expect(calls[0]).toMatchObject({ table: 'user_profiles', filters: [['user_id', 'user-1']] })
    const full = fakeDb({ preferred_name: '  ', full_name: 'Joana Silva' })
    expect(await loadMyProfileName(full.db, 'org-a', 'user-1')).toBe('Joana Silva')
    expect(await loadMyProfileName(fakeDb(null).db, 'org-a', 'user-1')).toBeNull()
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

/** Banco que falha: devolvendo erro ou rejeitando a consulta. */
function brokenDb(mode: 'error' | 'reject') {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => {
      if (mode === 'reject') throw new Error('fetch failed')
      return { data: null, error: { message: 'falha de teste para ana@exemplo.pt' } }
    },
  }
  return { from: () => query } as never
}

describe('falha nas leituras da casca não derruba a área logada', () => {
  const ORG = '0b000000-0000-4000-8000-000000000002'
  const USER = '0a000000-0000-4000-8000-000000000002'
  afterEach(() => {
    vi.restoreAllMocks()
  })

  for (const mode of ['error', 'reject'] as const) {
    it(`${mode}: segue sem perfil e sem cidade, e registra sem dado pessoal`, async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(await loadMyRoleName(brokenDb(mode), ORG, USER)).toBe('')
      expect(await loadClinicCity(brokenDb(mode), ORG)).toBeNull()
      expect(log).toHaveBeenCalledTimes(2)
      const lines = log.mock.calls.map((c) => String(c[0]))
      for (const line of lines) {
        expect(JSON.parse(line)).toMatchObject({ level: 'error', orgId: ORG })
        expect(line).not.toContain(USER)
        expect(line).not.toContain('ana@exemplo.pt')
      }
    })
  }
})
