// Religar um número desligado (2.2c). Banco e WAHA falsos: o teste olha o que a ação manda gravar,
// o que sai para o WAHA e a chave de erro que chega à tela.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { disconnectChannel, reenableChannel } from '@/lib/channels/actions'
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
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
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
  updateChannelHealth: vi.fn(),
}))
vi.mock('@/lib/channels/waha-client', async (original) => ({
  ...(await original<typeof import('@/lib/channels/waha-client')>()),
  createWahaClient: () => ({
    startSession: spies.startSession,
    deleteSession: spies.deleteSession,
    logout: spies.logout,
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
