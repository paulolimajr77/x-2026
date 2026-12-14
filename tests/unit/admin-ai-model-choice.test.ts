// /admin: escolher o modelo da IA incluída exige preço cadastrado e uma chamada de verificação
// (2.7). O banco e o provedor são falsos: o teste olha o que a ação recusa e o que manda gravar.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { savePlatformAiPrice, setPlatformAiChoice } from '@/lib/admin/ai-actions'
import { verifyModel } from '@/lib/ai/verify-model'
import { encryptSecret } from '@/lib/crypto/aes-gcm'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const CREDENTIAL = 'c0000000-0000-4000-8000-00000000000c'
const MASTER = Buffer.from('chave-mestra-falsa-de-32-bytes!!').toString('base64')

const spies = vi.hoisted(() => ({ rpc: vi.fn(), secret: vi.fn() }))

vi.mock('@/lib/admin/guard', () => ({ requirePlatformAdmin: async () => {} }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
}))
vi.mock('@/lib/supabase/ai-secrets', () => ({ readPlatformAiSecret: spies.secret }))
vi.mock('@/lib/ai/verify-model', () => ({ verifyModel: vi.fn() }))

beforeEach(() => {
  vi.stubEnv('APP_ENCRYPTION_KEY', MASTER)
  spies.secret.mockResolvedValue({
    error: null,
    data: [
      {
        provider: 'openai',
        base_url: null,
        api_key_ciphertext: encryptSecret(
          'sk-incluida',
          MASTER,
          `ai:included:${ORG}:${CREDENTIAL}`,
        ),
      },
    ],
  })
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (fn: string, args?: Record<string, unknown>) => ({
    data:
      fn === 'platform_ai_model_priced'
        ? args?.p_provider === 'openai' && args.p_model === 'com-preco'
        : null,
    error: null,
  }))
  vi.mocked(verifyModel).mockReset()
  vi.mocked(verifyModel).mockResolvedValue('ok')
})

function choose(model: string, point = '', credentialId = CREDENTIAL) {
  const fd = new FormData()
  fd.set('point', point)
  fd.set('credentialId', credentialId)
  fd.set('model', model)
  return setPlatformAiChoice(ORG, null, fd)
}
const saved = () => spies.rpc.mock.calls.filter((c) => c[0] === 'platform_set_ai_choice')

describe('escolher o modelo da IA incluída', () => {
  it('sem preço: recusa antes de chamar o provedor e não grava', async () => {
    expect(await choose('sem-preco')).toEqual({ ok: false, error: 'priceRequired' })
    expect(verifyModel).not.toHaveBeenCalled()
    expect(saved()).toEqual([])
  })

  it('com preço: verifica com a chave incluída (15 s) e grava como verificado', async () => {
    expect(await choose('com-preco')).toEqual({ ok: true })
    expect(vi.mocked(verifyModel).mock.calls[0]).toEqual([
      { provider: 'openai', model: 'com-preco', apiKey: 'sk-incluida', baseUrl: null },
      { timeoutMs: 15_000 },
    ])
    expect(saved()[0][1]).toEqual({
      p_org: ORG,
      p_point: null,
      p_credential: CREDENTIAL,
      p_model: 'com-preco',
      p_verified: true,
    })
  })

  it.each([
    ['invalid_key', 'invalidKey'],
    ['rate_limited', 'rateLimited'],
    ['no_tools', 'noTools'],
    ['unreachable', 'unreachable'],
  ] as const)('verificação %s: recusa com %s e não grava', async (check, error) => {
    vi.mocked(verifyModel).mockResolvedValue(check)
    expect(await choose('com-preco')).toEqual({ ok: false, error })
    expect(saved()).toEqual([])
  })

  it('uso especialista não passa pela chamada com ferramenta', async () => {
    expect(await choose('com-preco', 'kb_index')).toEqual({ ok: true })
    expect(verifyModel).not.toHaveBeenCalled()
    expect(saved()[0][1]).toMatchObject({ p_point: 'kb_index', p_verified: false })
  })

  it('tirar o modelo não pede preço nem verificação', async () => {
    expect(await choose('', '', '')).toEqual({ ok: true })
    expect(spies.secret).not.toHaveBeenCalled()
    expect(saved()[0][1]).toMatchObject({ p_credential: null, p_verified: false })
  })
})

describe('preço com faixa de contexto longo', () => {
  const save = (longThreshold: string) => {
    const fd = new FormData()
    const fields = { provider: 'openai', model: 'm', input: '1', output: '2', cached: '' }
    const long = { longThreshold, longInput: '2', longOutput: '4', longCached: '' }
    for (const [k, v] of Object.entries({ ...fields, ...long })) fd.set(k, v)
    return savePlatformAiPrice(null, fd)
  }
  const sent = () => spies.rpc.mock.calls.find((c) => c[0] === 'platform_set_ai_price')?.[1]

  it.each(['200000', '200.000', '200 000'])('"%s" são duzentos mil tokens', async (typed) => {
    expect(await save(typed)).toEqual({ ok: true })
    expect(sent()).toMatchObject({ p_long_threshold: 200_000 })
  })

  it.each(['200,5', '2e5', '-1', '0', '20.00', 'muitos'])('"%s" é recusado', async (typed) => {
    expect(await save(typed)).toEqual({ ok: false, error: 'invalidThreshold' })
    expect(sent()).toBeUndefined()
  })
})
