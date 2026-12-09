import { describe, expect, it, vi } from 'vitest'
import {
  ACTIVE_ORG_COOKIE,
  applyActiveOrgChoice,
  loadActiveOrg,
  type ActiveOrg,
  type ActiveOrgCookieStore,
  type ActiveOrgDb,
} from '@/lib/tenancy/active-org'
import { signActiveOrgCookie } from '@/lib/tenancy/cookie'

// 1.41-7: o usuário da sessão vem de getSessionUser() (uma conferência por requisição, guardada), e
// não de um auth.getUser() próprio, que faria uma segunda ida ao servidor de autenticação.
const session = vi.hoisted(() => ({
  user: null as { id: string } | null,
  sessionCalls: 0,
  dbCalls: 0,
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
  getSessionUser: async () => {
    session.sessionCalls += 1
    return session.user
  },
}))

// Segredo FALSO, só deste teste.
const SECRET = 'segredo-falso-do-teste-active-org-0123456789'
const USER = '0a000000-0000-4000-8000-000000000004'
const OTHER_USER = '0a000000-0000-4000-8000-000000000001'

const ORG_BR: ActiveOrg = {
  id: '0b000000-0000-4000-8000-000000000001',
  name: 'Clínica Teste BR',
  country: 'BR',
  currency: 'BRL',
  locale: 'pt-BR',
  timezone: 'America/Sao_Paulo',
}
const ORG_PT: ActiveOrg = {
  id: '0b000000-0000-4000-8000-000000000002',
  name: 'Clínica Teste PT',
  country: 'PT',
  currency: 'EUR',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
}
const FOREIGN_ORG = '0b000000-0000-4000-8000-0000000000ff'

type Query = { table: string; select?: string; filters: [string, unknown][]; orders: string[] }

/** Supabase simulado: auth.getUser e a consulta de memberships (encadeada, como o supabase-js). */
function fakeDb(userId: string | null, orgs: ActiveOrg[], error: string | null = null) {
  const queries: Query[] = []
  session.user = userId ? { id: userId } : null
  session.sessionCalls = 0
  session.dbCalls = 0
  const db = {
    auth: {
      getUser: async () => {
        session.dbCalls += 1
        return { data: { user: userId ? { id: userId } : null }, error: null }
      },
    },
    from(table: string) {
      const q: Query = { table, filters: [], orders: [] }
      queries.push(q)
      const chain = {
        select(cols: string) {
          q.select = cols
          return chain
        },
        eq(col: string, value: unknown) {
          q.filters.push([col, value])
          return chain
        },
        order(col: string) {
          q.orders.push(col)
          return chain
        },
        then<T>(resolve: (v: { data: unknown; error: unknown }) => T) {
          if (error) return Promise.resolve(resolve({ data: null, error: { message: error } }))
          const rows = orgs.map((o) => ({
            organization_id: o.id,
            organizations: { ...o },
          }))
          return Promise.resolve(resolve({ data: rows, error: null }))
        },
      }
      return chain
    },
  }
  return { db: db as unknown as ActiveOrgDb, queries }
}

function fakeCookies(initial?: string, opts: { readOnly?: boolean } = {}) {
  let value = initial
  const writes: { value: string | null; options?: Record<string, unknown> }[] = []
  const store: ActiveOrgCookieStore = {
    get: (name) => (name === ACTIVE_ORG_COOKIE && value !== undefined ? { value } : undefined),
    set: (name, v, options) => {
      if (opts.readOnly) throw new Error('Cookies can only be modified in a Server Action')
      expect(name).toBe(ACTIVE_ORG_COOKIE)
      value = v
      writes.push({ value: v, options: options as Record<string, unknown> })
    },
    delete: (name) => {
      if (opts.readOnly) throw new Error('Cookies can only be modified in a Server Action')
      expect(name).toBe(ACTIVE_ORG_COOKIE)
      value = undefined
      writes.push({ value: null })
    },
  }
  return { store, writes, current: () => value }
}

describe('loadActiveOrg (getActiveOrg)', () => {
  it('cookie com clínica em que o usuário é membro ativo: devolve essa clínica', async () => {
    const { db, queries } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(signActiveOrgCookie(USER, ORG_PT.id, SECRET))

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_PT,
    )
    expect(cookies.writes).toEqual([])
    // A consulta é presa ao usuário da sessão e só a vínculos ativos.
    expect(queries[0].table).toBe('memberships')
    expect(queries[0].filters).toEqual([
      ['user_id', USER],
      ['status', 'active'],
    ])
    expect(queries[0].orders).toEqual(['created_at', 'organization_id'])
  })

  it('cookie com id de clínica alheia (assinado certo): primeira clínica válida e reescreve o cookie', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(signActiveOrgCookie(USER, FOREIGN_ORG, SECRET))

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
    expect(cookies.current()).toBe(signActiveOrgCookie(USER, ORG_BR.id, SECRET))
    expect(cookies.writes[0].options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    })
  })

  it('cookie com assinatura inválida: primeira clínica válida e reescreve o cookie', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const forged = `${ORG_PT.id}.${'0'.repeat(64)}`
    const cookies = fakeCookies(forged)

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
    expect(cookies.current()).toBe(signActiveOrgCookie(USER, ORG_BR.id, SECRET))
  })

  it('cookie sem assinatura (só o id): primeira clínica válida', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(ORG_PT.id)

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
  })

  it('cookie assinado para OUTRO usuário não vale para este', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(signActiveOrgCookie(OTHER_USER, ORG_PT.id, SECRET))

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
  })

  it('cookie assinado com outro segredo não vale', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(
      signActiveOrgCookie(USER, ORG_PT.id, 'outro-segredo-falso-0123456789-abcdef'),
    )

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
  })

  it('sem cookie: primeira clínica válida e grava o cookie', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(undefined)

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
    expect(cookies.current()).toBe(signActiveOrgCookie(USER, ORG_BR.id, SECRET))
  })

  it('usuário sem clínica: null e apaga o cookie', async () => {
    const { db } = fakeDb(USER, [])
    const cookies = fakeCookies(signActiveOrgCookie(USER, ORG_PT.id, SECRET))

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toBeNull()
    expect(cookies.current()).toBeUndefined()
  })

  it('sem sessão: null, sem consultar memberships', async () => {
    const { db, queries } = fakeDb(null, [ORG_BR])
    const cookies = fakeCookies(signActiveOrgCookie(USER, ORG_BR.id, SECRET))

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toBeNull()
    expect(queries).toEqual([])
  })

  it('em Server Component (cookie só leitura): devolve a clínica válida mesmo sem conseguir reescrever', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(signActiveOrgCookie(USER, FOREIGN_ORG, SECRET), { readOnly: true })

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_BR,
    )
  })

  it('erro do banco: exceção (falha fechada, não cai numa clínica qualquer)', async () => {
    const { db } = fakeDb(USER, [ORG_BR], 'boom')
    const cookies = fakeCookies(undefined)

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).rejects.toThrow(
      /boom/,
    )
  })

  it('segredo ausente ou curto: erro de configuração', async () => {
    const { db } = fakeDb(USER, [ORG_BR])
    const cookies = fakeCookies(undefined)

    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: 'curto' })).rejects.toThrow(
      /AUTH_COOKIE_SECRET/,
    )
  })
})

describe('usuário da sessão (1.41-7)', () => {
  it('ler a clínica ativa usa getSessionUser() uma vez e não chama auth.getUser() de novo', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(signActiveOrgCookie(USER, ORG_PT.id, SECRET))
    await expect(loadActiveOrg({ db, cookies: cookies.store, secret: SECRET })).resolves.toEqual(
      ORG_PT,
    )
    expect(session.sessionCalls).toBe(1)
    expect(session.dbCalls).toBe(0)
  })

  it('trocar de clínica também: sem auth.getUser() próprio', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    await applyActiveOrgChoice({ db, cookies: fakeCookies().store, secret: SECRET }, ORG_PT.id)
    expect(session.dbCalls).toBe(0)
  })

  it('sem sessão: nenhuma clínica', async () => {
    const { db } = fakeDb(null, [ORG_BR])
    await expect(
      loadActiveOrg({ db, cookies: fakeCookies().store, secret: SECRET }),
    ).resolves.toBeNull()
    expect(session.dbCalls).toBe(0)
  })
})

describe('applyActiveOrgChoice (setActiveOrg)', () => {
  it('aceita clínica em que o usuário é membro ativo e grava o cookie assinado', async () => {
    const { db } = fakeDb(USER, [ORG_BR, ORG_PT])
    const cookies = fakeCookies(undefined)

    await expect(
      applyActiveOrgChoice({ db, cookies: cookies.store, secret: SECRET }, ORG_PT.id),
    ).resolves.toEqual(ORG_PT)
    expect(cookies.current()).toBe(signActiveOrgCookie(USER, ORG_PT.id, SECRET))
  })

  it('recusa clínica alheia sem mexer no cookie e sem dizer se ela existe', async () => {
    const { db } = fakeDb(USER, [ORG_BR])
    const cookies = fakeCookies(signActiveOrgCookie(USER, ORG_BR.id, SECRET))

    const err = await applyActiveOrgChoice(
      { db, cookies: cookies.store, secret: SECRET },
      FOREIGN_ORG,
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe('invalid_org')
    expect(cookies.writes).toEqual([])
  })

  it('id que não é UUID: mesma recusa', async () => {
    const { db } = fakeDb(USER, [ORG_BR])
    const cookies = fakeCookies(undefined)

    await expect(
      applyActiveOrgChoice({ db, cookies: cookies.store, secret: SECRET }, "x' or 1=1"),
    ).rejects.toThrow('invalid_org')
  })

  it('sem sessão: mesma recusa', async () => {
    const { db } = fakeDb(null, [ORG_BR])
    const cookies = fakeCookies(undefined)

    await expect(
      applyActiveOrgChoice({ db, cookies: cookies.store, secret: SECRET }, ORG_BR.id),
    ).rejects.toThrow('invalid_org')
    expect(cookies.writes).toEqual([])
  })
})
