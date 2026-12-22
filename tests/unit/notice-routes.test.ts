// 2.4n: as duas rotas de aviso: mesma origem, sessão no servidor, clínica da sessão, 404 e sem cache.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), org: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: mock.getUser }, rpc: mock.rpc }),
}))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: mock.org }))

import { GET as badge } from '@/app/api/v1/inbox/badge/route'
import { GET as notice } from '@/app/api/v1/conversations/[id]/notice/route'

const ID = '5b1d2a0e-1111-4222-8333-444455556666'
const SOUND_ID = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-12-22T10:00:00Z'
const FACTS = {
  me: 'eu',
  snapshot: {
    orgStatus: 'active',
    assignedUserId: null,
    handoffAt: null,
    aiModule: false,
    hours: [],
    holidays: [],
  },
  agents: [],
  channelId: 'c',
  contact: { candidates: [], originChannelId: null },
  lastAgentId: null,
  meIsAdmin: false,
  meIsChannelResponsible: false,
  channelResponsibles: 0,
  shownName: '+351912345678',
  preview: 'x'.repeat(500),
  previewKind: null,
  assignedBy: null,
  assignedAt: null,
  now: NOW,
}
const callNotice = (query = '', headers: Record<string, string> = {}, id = ID) =>
  notice(new Request(`https://c.pt/api/v1/conversations/${id}/notice${query}`, { headers }), {
    params: Promise.resolve({ id }),
  })
const callBadge = (headers: Record<string, string> = {}) =>
  badge(new Request('https://c.pt/api/v1/inbox/badge', { headers }))

beforeEach(() => {
  vi.clearAllMocks()
  mock.getUser.mockResolvedValue({ data: { user: { id: 'eu' } }, error: null })
  mock.org.mockResolvedValue({ id: 'org-da-sessao' })
  mock.rpc.mockResolvedValue({ data: FACTS, error: null })
})

describe.each([
  ['badge', () => callBadge()],
  ['notice', () => callNotice()],
])('conferência comum (%s)', (_name, call) => {
  it('sem sessão: 401 sem chamar o banco', async () => {
    mock.getUser.mockResolvedValue({ data: { user: null }, error: new Error('x') })
    const res = await call()
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0')
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('sem clínica ativa: 404', async () => {
    mock.org.mockResolvedValue(null)
    expect((await call()).status).toBe(404)
  })
})

describe('aba velha: a clínica desenhada difere da ativa', () => {
  it('badge e notice respondem 409 sem chamar o banco', async () => {
    const b = await badge(new Request('https://c.pt/api/v1/inbox/badge?org=outra'))
    const n = await notice(
      new Request(`https://c.pt/api/v1/conversations/${ID}/notice?org=outra`),
      { params: Promise.resolve({ id: ID }) },
    )
    expect([b.status, n.status]).toEqual([409, 409])
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('a mesma clínica passa', async () => {
    mock.rpc.mockResolvedValue({ data: { unread: 1, waiting: 0 }, error: null })
    const b = await badge(new Request('https://c.pt/api/v1/inbox/badge?org=org-da-sessao'))
    expect(b.status).toBe(200)
  })
})

describe('GET /api/v1/inbox/badge', () => {
  it('devolve não lidas e à espera, da clínica da SESSÃO', async () => {
    mock.rpc.mockResolvedValue({ data: { unread: 11, waiting: 2 }, error: null })
    const res = await callBadge()
    expect(await res.json()).toEqual({ data: { unread: 11, waiting: 2 } })
    expect(mock.rpc).toHaveBeenCalledWith('inbox_badge_counts', { p_org: 'org-da-sessao' })
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0')
  })
  it('pedido de outra origem: 403', async () => {
    expect((await callBadge({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('sem permissão no banco: 403; banco fora: 502', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
    expect((await callBadge()).status).toBe(403)
    mock.rpc.mockResolvedValue({ data: null, error: { code: 'XX000' } })
    expect((await callBadge()).status).toBe(502)
  })
})

describe('GET /api/v1/conversations/[id]/notice', () => {
  it('a clínica vem da sessão e o nome sem cadastro vira número formatado, texto cortado', async () => {
    const res = await callNotice()
    const { data } = await res.json()
    expect(mock.rpc).toHaveBeenCalledWith('conversation_notice_facts', {
      p_org: 'org-da-sessao',
      p_conversation_id: ID,
    })
    expect(data.notify).toBe(true)
    expect(data.title).toBe('912 345 678')
    expect(Array.from(data.content)).toHaveLength(140)
    // Sem opções gravadas, o padrão fora do app é não mostrar nada, com a cor do canal e sem som próprio.
    expect(data.lockScreen).toBe('hidden')
    expect(data.color).toBe(true)
    expect(data.soundUrl).toBeNull()
  })
  it('as opções da clínica vêm do banco: o que aparece fora do app, a cor e o som próprio', async () => {
    mock.rpc.mockResolvedValue({
      data: {
        ...FACTS,
        options: { lockScreen: 'name_and_text', channelColor: false, soundId: SOUND_ID },
      },
      error: null,
    })
    const { data } = await (await callNotice()).json()
    expect(data.lockScreen).toBe('name_and_text')
    expect(data.color).toBe(false)
    expect(data.soundUrl).toBe(`/api/v1/settings/sounds/handoff?v=${SOUND_ID}`)
  })
  it('opção desconhecida cai no padrão de fábrica (nada fora do app)', async () => {
    mock.rpc.mockResolvedValue({
      data: { ...FACTS, options: { lockScreen: 'tudo', channelColor: 'sim', soundId: '../x' } },
      error: null,
    })
    const { data } = await (await callNotice()).json()
    expect(data.lockScreen).toBe('hidden')
    expect(data.color).toBe(true)
    expect(data.soundUrl).toBeNull()
  })
  it('conversa que a pessoa não vê (null do banco): 404', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: null })
    expect((await callNotice()).status).toBe(404)
  })
  it('id que não é uuid: 404 sem chamar o banco', async () => {
    expect((await callNotice('', {}, 'abc')).status).toBe(404)
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('mensagem com mais de 2 minutos NO RELÓGIO DO SERVIDOR não avisa; recente avisa', async () => {
    expect((await (await callNotice('?at=2026-12-22T09:50:00Z')).json()).data.notify).toBe(false)
    expect((await (await callNotice('?at=2026-12-22T09:59:00Z')).json()).data.notify).toBe(true)
  })
  it('a decisão é a do servidor: com responsável outro, não avisa', async () => {
    mock.rpc.mockResolvedValue({
      data: { ...FACTS, snapshot: { ...FACTS.snapshot, assignedUserId: 'colega' } },
      error: null,
    })
    expect((await (await callNotice()).json()).data.notify).toBe(false)
  })
  it('permissão recusada no banco: 403', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
    expect((await callNotice()).status).toBe(403)
  })
  it('pedido de outra origem: 403', async () => {
    expect((await callNotice('', { 'sec-fetch-site': 'same-site' })).status).toBe(403)
  })
})
