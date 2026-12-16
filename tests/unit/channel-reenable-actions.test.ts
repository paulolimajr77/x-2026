// Religar um número desligado (2.2c). Banco e WAHA falsos: o teste olha o que a ação manda gravar,
// o que sai para o WAHA e a chave de erro que chega à tela.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  disconnectChannel,
  getConnectionState,
  reconnectChannel,
  reenableChannel,
} from '@/lib/channels/actions'
import { WahaError } from '@/lib/channels/waha-client'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'
const SESSION = 'cb0000000_c0000000'

const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  saveChannelSecret: vi.fn(),
  abortWahaChannel: vi.fn(),
  startSession: vi.fn(),
  deleteSession: vi.fn(),
  logout: vi.fn(),
  getSession: vi.fn(),
  listSessions: vi.fn(),
  start: vi.fn(),
  restart: vi.fn(),
  updateSessionConfig: vi.fn(),
  claim: vi.fn(),
  proxy: vi.fn(),
  updateChannelHealth: vi.fn(),
}))
const row = vi.hoisted(() => ({
  status: 'connected',
  phone_e164: '+351910000001',
  restricted_at: null as string | null,
  restricted_code: null as string | null,
}))
const org = vi.hoisted(() => ({
  id: 'b0000000-0000-4000-8000-00000000000b',
  name: 'Clínica B',
  country: 'PT',
  currency: 'EUR',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => org }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => {
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({ data: { ...row }, error: null }),
    }
    for (const name of ['select', 'eq', 'neq']) query[name] = () => query
    return { rpc: spies.rpc, from: () => query }
  },
}))
vi.mock('@/lib/supabase/waha-admin', () => ({
  loadWahaRuntime: async () => ({
    organizationId: 'b0000000-0000-4000-8000-00000000000b',
    session: 'cb0000000_c0000000',
    baseUrl: 'http://waha',
    apiKey: 'chave',
  }),
  saveChannelSecret: spies.saveChannelSecret,
  abortWahaChannel: spies.abortWahaChannel,
  updateChannelHealth: spies.updateChannelHealth,
  claimChannelRestart: spies.claim,
  loadChannelRuntime: async () => ({}),
  runtimeProxy: spies.proxy,
}))
vi.mock('@/lib/channels/waha-client', async (original) => ({
  ...(await original<typeof import('@/lib/channels/waha-client')>()),
  createWahaClient: () => ({
    startSession: spies.startSession,
    deleteSession: spies.deleteSession,
    logout: spies.logout,
    getSession: spies.getSession,
    listSessions: spies.listSessions,
    start: spies.start,
    restart: spies.restart,
    updateSessionConfig: spies.updateSessionConfig,
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))

let dbError: { message: string; code?: string } | null

beforeEach(() => {
  vi.clearAllMocks()
  dbError = null
  spies.startSession.mockResolvedValue(undefined)
  spies.deleteSession.mockResolvedValue(undefined)
  spies.logout.mockResolvedValue(undefined)
  spies.proxy.mockReturnValue(null)
  row.status = 'connected'
  row.restricted_at = null
  row.restricted_code = null
  spies.rpc.mockImplementation(async () => ({
    data: dbError ? null : [{ channel_id: ID, webhook_token: 'token-novo' }],
    error: dbError,
  }))
})

const reenable = () => reenableChannel(ORG, ID, { riskAccepted: true })

describe('religar um número desligado', () => {
  it('sem o aceite do risco não chama o banco nem o WAHA', async () => {
    expect(await reenableChannel(ORG, ID, { riskAccepted: false })).toMatchObject({
      ok: false,
      error: 'generic',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.startSession).not.toHaveBeenCalled()
  })

  it('religa na clínica ativa, grava o segredo novo e abre a sessão com o token novo', async () => {
    expect(await reenable()).toEqual({ ok: true, channelId: ID })
    expect(spies.rpc.mock.calls).toEqual([
      ['reenable_whatsapp_waha', { p_org: ORG, p_channel_id: ID }],
    ])
    const [channel, orgId, secret] = spies.saveChannelSecret.mock.calls[0]!
    expect([channel, orgId]).toEqual([ID, ORG])
    expect(secret).toMatch(/^[0-9a-f]{64}$/)
    expect(spies.startSession).toHaveBeenCalledWith(
      SESSION,
      expect.stringMatching(/\/api\/webhooks\/waha\/token-novo$/),
      secret,
      null,
    )
    expect(spies.abortWahaChannel).not.toHaveBeenCalled()
  })

  it.each([
    ['channel_limit_reached', 'channel_limit_reached', '22023'],
    ['no_waha_capacity', 'noCapacity', '22023'],
    ['channel_not_found', 'channel_not_found', '22023'],
    ['forbidden', 'forbidden', '42501'],
  ])('%s do banco vira %s na tela e nada sai para o WAHA', async (message, error, code) => {
    dbError = { message, code }
    expect(await reenable()).toMatchObject({ ok: false, error })
    expect(spies.saveChannelSecret).not.toHaveBeenCalled()
    expect(spies.startSession).not.toHaveBeenCalled()
    expect(spies.abortWahaChannel).not.toHaveBeenCalled()
  })

  it('se o WAHA falha, apaga a sessão e desliga o canal de novo', async () => {
    spies.startSession.mockRejectedValue(new WahaError('waha_http_500'))
    expect(await reenable()).toMatchObject({ ok: false, error: 'wahaUnreachable' })
    expect(spies.deleteSession).toHaveBeenCalledWith(SESSION)
    expect(spies.abortWahaChannel).toHaveBeenCalledWith(ID)
  })
})

describe('desligar', () => {
  it('apaga a sessão sem o "logout" antes (o apagar do WAHA já sai da conta)', async () => {
    expect(await disconnectChannel(ORG, ID)).toEqual({ ok: true })
    expect(spies.deleteSession).toHaveBeenCalledWith(SESSION)
    expect(spies.logout).not.toHaveBeenCalled()
  })
})

const PROXY = { scheme: 'http', servidor: 'p:1', usuario: null, senha: null }
const session = (status: string, config = {}) => [{ name: SESSION, status, me: null, config }]

describe('proxy do número', () => {
  it('a sessão nova nasce com o proxy', async () => {
    spies.proxy.mockReturnValue(PROXY)
    await reenable()
    expect(spies.startSession.mock.calls[0]![3]).toEqual({ scheme: 'http', server: 'p:1' })
  })
})

describe('religar a sessão', () => {
  beforeEach(() => spies.claim.mockResolvedValue(true))

  it('duas vezes seguidas: um reinício só', async () => {
    spies.listSessions.mockResolvedValue(session('FAILED'))
    spies.claim.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await reconnectChannel(ORG, ID)).toMatchObject({ ok: true })
    expect(await reconnectChannel(ORG, ID)).toMatchObject({ ok: true })
    expect(spies.restart).toHaveBeenCalledTimes(1)
    expect(spies.claim).toHaveBeenCalledWith(ID, 30)
  })

  it('acerta o proxy antes de ligar', async () => {
    spies.listSessions.mockResolvedValue(session('STOPPED', { webhooks: [] }))
    spies.proxy.mockReturnValue(PROXY)
    await reconnectChannel(ORG, ID)
    expect(spies.updateSessionConfig).toHaveBeenCalledWith(SESSION, {
      webhooks: [],
      proxy: { scheme: 'http', server: 'p:1' },
    })
    expect(spies.start).toHaveBeenCalledWith(SESSION)
  })

  it('número restrito: sem confirmar não toca no WAHA; confirmando, religa', async () => {
    row.restricted_at = new Date().toISOString()
    row.restricted_code = '463'
    spies.listSessions.mockResolvedValue(session('WORKING'))
    expect(await reconnectChannel(ORG, ID)).toMatchObject({ ok: false, error: 'numero_restrito' })
    expect(spies.claim).not.toHaveBeenCalled()
    expect(spies.logout).not.toHaveBeenCalled()
    expect(await reconnectChannel(ORG, ID, true)).toMatchObject({ ok: true })
    expect(spies.start).toHaveBeenCalledWith(SESSION)
  })

  it('sessão que sumiu: nada é tocado', async () => {
    spies.listSessions.mockResolvedValue([])
    expect(await reconnectChannel(ORG, ID)).toMatchObject({ ok: false, error: 'sessionLost' })
    expect(spies.claim).not.toHaveBeenCalled()
  })
})

describe('a tela não reinicia sessão', () => {
  it.each([
    ['connecting', 'connecting'],
    ['error', 'error'],
  ])('canal %s com sessão em STARTING fica %s', async (before, after) => {
    row.status = before
    spies.getSession.mockResolvedValue({ status: 'STARTING', phone: null })
    expect(await getConnectionState(ORG, ID)).toMatchObject({ ok: true, status: after })
    expect(spies.restart).not.toHaveBeenCalled()
  })
})
