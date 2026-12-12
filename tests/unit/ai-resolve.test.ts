// Resolução de chave e modelo (2.6): db.rpc falso, cifra de verdade com chaves de mentira.
import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_POINTS,
  AI_PROVIDERS,
  isModelId,
  orgKeyContext,
  platformKeyContext,
  POINT_MODULE,
} from '@/lib/ai/catalog'
import { resolveAiChain } from '@/lib/ai/resolve'
import { encryptSecret } from '@/lib/crypto/aes-gcm'

const ORG = 'a0000000-0000-4000-8000-00000000000a'
const OTHER_ORG = 'b0000000-0000-4000-8000-00000000000b'
const MASTER = randomBytes(32).toString('base64')

const ORG_KEY = 'chave-ok-da-clinica'
const PLATFORM_KEY = 'chave-ok-da-plataforma'
const ENV_KEY = 'chave-ok-do-ambiente'

const env = (vars: Record<string, string> = { APP_ENCRYPTION_KEY: MASTER }) =>
  vars as unknown as NodeJS.ProcessEnv
const orgCipher = (org = ORG) => encryptSecret(ORG_KEY, MASTER, orgKeyContext(org, 'openai'))
const platformCipher = () => encryptSecret(PLATFORM_KEY, MASTER, platformKeyContext('openai'))

type Row = Record<string, unknown>
const row = (extra: Row): Row => ({
  status: 'ok',
  provider: 'openai',
  base_url: null,
  api_key_ciphertext: null,
  module_key: 'ai_agent',
  allowance_usd_cents: 1234,
  ...extra,
})
const own = (extra: Row = {}) =>
  row({ rank: 2, source: 'own', model: 'modelo-a', api_key_ciphertext: orgCipher(), ...extra })
const platform = (extra: Row = {}) =>
  row({
    rank: 3,
    source: 'platform',
    model: 'modelo-p',
    api_key_ciphertext: platformCipher(),
    ...extra,
  })

function fakeDb(rows: Row[]) {
  const rpc = vi.fn(async () => ({ data: rows, error: null }))
  return { rpc, db: { rpc } as unknown as SupabaseClient }
}
const resolve = (rows: Row[], environment = env()) =>
  resolveAiChain(fakeDb(rows).db, ORG, 'attendance', environment)

const ownStep = {
  usable: true,
  source: 'own',
  provider: 'openai',
  model: 'modelo-a',
  apiKey: ORG_KEY,
  baseUrl: null,
}
const platformStep = {
  usable: true,
  source: 'platform',
  provider: 'openai',
  model: 'modelo-p',
  apiKey: PLATFORM_KEY,
  baseUrl: null,
}

afterEach(() => vi.restoreAllMocks())

describe('catálogo', () => {
  it('provedores, pontos e módulo de cada ponto', () => {
    expect([...AI_PROVIDERS].sort()).toEqual(
      ['anthropic', 'custom', 'deepseek', 'google', 'openai', 'openrouter'].sort(),
    )
    expect([...AI_POINTS].sort()).toEqual(Object.keys(POINT_MODULE).sort())
    expect(POINT_MODULE).toEqual({
      attendance: 'ai_agent',
      followup: 'ai_agent',
      classifier: 'ai_agent',
      embeddings: 'ai_agent',
      assistant: 'internal_assistant',
      records: 'ai_records',
    })
  })

  it('formato do modelo', () => {
    expect(isModelId('meta-llama/llama-3.3:free')).toBe(true)
    for (const bad of ['', 'com espaço', 'a?b', 'x'.repeat(121)]) expect(isModelId(bad)).toBe(false)
  })

  it('contexto da cifra por clínica e da plataforma', () => {
    expect(orgKeyContext(ORG, 'openai')).toBe(`ai:org:${ORG}:openai`)
    expect(platformKeyContext('google')).toBe('ai:platform:google')
  })
})

describe('resolveAiChain', () => {
  it('pergunta ao banco exatamente pela clínica e pelo ponto recebidos', async () => {
    const { db, rpc } = fakeDb([platform()])
    await resolveAiChain(db, ORG, 'attendance', env())
    expect(rpc).toHaveBeenCalledWith('ai_config_for_call', { p_org: ORG, p_point: 'attendance' })
  })

  it('devolve própria e depois plataforma, já decifradas, com a cota em centavos', async () => {
    expect(await resolve([own(), platform()])).toEqual({
      ok: true,
      organizationId: ORG,
      point: 'attendance',
      moduleKey: 'ai_agent',
      allowanceUsdCents: 1234,
      steps: [ownStep, platformStep],
    })
  })

  it('a ordem é a do degrau, mesmo com as linhas trocadas', async () => {
    expect(await resolve([platform(), own()])).toMatchObject({ steps: [ownStep, platformStep] })
  })

  it('cota nula continua nula', async () => {
    expect(await resolve([platform({ allowance_usd_cents: null })])).toMatchObject({
      allowanceUsdCents: null,
    })
  })

  it('cifrado de outra clínica: a própria fica key_unreadable e a plataforma continua', async () => {
    const result = await resolve([own({ api_key_ciphertext: orgCipher(OTHER_ORG) }), platform()])
    expect(result).toMatchObject({
      ok: true,
      steps: [{ usable: false, source: 'own', reason: 'key_unreadable' }, platformStep],
    })
    expect(JSON.stringify(result)).not.toContain(ORG_KEY)
  })

  it('chave própria desligada: degrau inutilizável e plataforma abaixo', async () => {
    const result = await resolve([
      own({ status: 'own_key_disabled', api_key_ciphertext: null }),
      platform(),
    ])
    expect(result).toMatchObject({
      steps: [{ usable: false, source: 'own', reason: 'own_key_disabled' }, platformStep],
    })
  })

  it('plataforma sem cifrado e openai usa OPENAI_API_KEY', async () => {
    const result = await resolve(
      [platform({ api_key_ciphertext: null })],
      env({ APP_ENCRYPTION_KEY: MASTER, OPENAI_API_KEY: ENV_KEY }),
    )
    expect(result).toMatchObject({ ok: true, steps: [{ ...platformStep, apiKey: ENV_KEY }] })
  })

  it.each([
    ['variável vazia', 'openai', ''],
    ['variável ausente', 'openai', undefined],
    ['outro provedor', 'anthropic', ENV_KEY],
  ])('plataforma sem cifrado, %s: not_configured', async (_label, provider, value) => {
    const vars: Record<string, string> = { APP_ENCRYPTION_KEY: MASTER }
    if (value !== undefined) vars.OPENAI_API_KEY = value
    const result = await resolve([platform({ provider, api_key_ciphertext: null })], env(vars))
    expect(result).toEqual({ ok: false, reason: 'not_configured' })
  })

  it('a plataforma nunca usa o endereço nem o degrau da clínica', async () => {
    const custom = own({
      provider: 'custom',
      base_url: 'https://clinica.exemplo.com/v1',
      api_key_ciphertext: encryptSecret(ORG_KEY, MASTER, orgKeyContext(ORG, 'custom')),
    })
    const result = await resolve([custom, platform()])
    expect(result).toMatchObject({
      steps: [
        { ...ownStep, provider: 'custom', baseUrl: 'https://clinica.exemplo.com/v1' },
        platformStep,
      ],
    })
  })

  it('sem APP_ENCRYPTION_KEY: própria key_unreadable, plataforma vale pelo ambiente, log limpo', async () => {
    const logs = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    )
    const cipher = orgCipher()
    const result = await resolve(
      [own({ api_key_ciphertext: cipher }), platform({ api_key_ciphertext: null })],
      env({ OPENAI_API_KEY: ENV_KEY }),
    )
    expect(result).toMatchObject({
      steps: [
        { usable: false, source: 'own', reason: 'key_unreadable' },
        { ...platformStep, apiKey: ENV_KEY },
      ],
    })
    const written = logs.flatMap((spy) => spy.mock.calls.flat().map(String)).join(' ')
    for (const secret of [cipher, ORG_KEY, ENV_KEY]) expect(written).not.toContain(secret)
  })

  it('cifrado da plataforma que não abre nunca vira degrau utilizável', async () => {
    const result = await resolve([platform()], env({}))
    expect(result.ok ? result.steps.filter((s) => s.usable) : []).toEqual([])
  })

  it.each(['org_inactive', 'module_off', 'not_configured'])(
    'status %s do banco vira o motivo, sem degraus',
    async (status) => {
      const result = await resolve([
        row({ rank: null, status, source: null, provider: null, model: null }),
      ])
      expect(result).toEqual({ ok: false, reason: status })
    },
  )
})
