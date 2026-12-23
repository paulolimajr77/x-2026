// Registro de usos e resolução de chave e modelo (2.6c): db.rpc falso, cifra de verdade com
// chaves de mentira.
import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_PROVIDERS, includedKeyContext, isModelId, orgKeyContext } from '@/lib/ai/catalog'
import { AI_POINTS, AI_ROLES, filterModels, POINTS, providerServes } from '@/lib/ai/points'
import { resolveAiChain } from '@/lib/ai/resolve'
import { encryptSecret } from '@/lib/crypto/aes-gcm'

const ORG = 'a0000000-0000-4000-8000-00000000000a'
const OTHER_ORG = 'b0000000-0000-4000-8000-00000000000b'
const OWN_ID = 'c0000000-0000-4000-8000-000000000001'
const INC_ID = 'c0000000-0000-4000-8000-000000000002'
const MASTER = randomBytes(32).toString('base64')

const ORG_KEY = 'chave-ok-da-clinica'
const INCLUDED_KEY = 'chave-ok-incluida'
const ENV_KEY = 'chave-ok-do-ambiente'

const env = (vars: Record<string, string> = { APP_ENCRYPTION_KEY: MASTER }) =>
  vars as unknown as NodeJS.ProcessEnv
const orgCipher = (org = ORG) => encryptSecret(ORG_KEY, MASTER, orgKeyContext(org, 'openai'))
const includedCipher = (org = ORG, id = INC_ID) =>
  encryptSecret(INCLUDED_KEY, MASTER, includedKeyContext(org, id))

type Row = Record<string, unknown>
const row = (extra: Row): Row => ({
  status: 'ok',
  origin: 'default',
  provider: 'openai',
  base_url: null,
  api_key_ciphertext: null,
  enabled: true,
  validated: true,
  module_key: 'ai_agent',
  allowance_usd_cents: 1234,
  own_keys_first: false,
  ...extra,
})
const own = (extra: Row = {}) =>
  row({
    source: 'own',
    credential_id: OWN_ID,
    model: 'modelo-a',
    api_key_ciphertext: orgCipher(),
    ...extra,
  })
const included = (extra: Row = {}) =>
  row({
    source: 'included',
    credential_id: INC_ID,
    model: 'modelo-i',
    api_key_ciphertext: includedCipher(),
    ...extra,
  })

function fakeDb(rows: Row[]) {
  const rpc = vi.fn(async () => ({ data: rows, error: null }))
  return { rpc, db: { rpc } as unknown as SupabaseClient }
}
const resolve = (
  rows: Row[],
  environment = env(),
  point: (typeof AI_POINTS)[number] = 'agent_turn',
) => resolveAiChain(fakeDb(rows).db, ORG, point, environment)

const ownStep = {
  usable: true,
  source: 'own',
  origin: 'default',
  credentialId: OWN_ID,
  provider: 'openai',
  model: 'modelo-a',
  apiKey: ORG_KEY,
  baseUrl: null,
}
const includedStep = {
  usable: true,
  source: 'included',
  origin: 'default',
  credentialId: INC_ID,
  provider: 'openai',
  model: 'modelo-i',
  apiKey: INCLUDED_KEY,
  baseUrl: null,
}
const spyLogs = () =>
  (['log', 'info', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  )
const written = (logs: ReturnType<typeof spyLogs>) =>
  logs.flatMap((spy) => spy.mock.calls.flat().map(String)).join(' ')

afterEach(() => vi.restoreAllMocks())

describe('catálogo', () => {
  it('provedores e formato do modelo', () => {
    expect([...AI_PROVIDERS].sort()).toEqual(
      ['anthropic', 'custom', 'deepseek', 'google', 'openai', 'openrouter'].sort(),
    )
    expect(isModelId('meta-llama/llama-3.3:free')).toBe(true)
    for (const bad of ['', 'com espaço', 'a?b', 'x'.repeat(121)]) expect(isModelId(bad)).toBe(false)
  })

  it('contexto da cifra: o da clínica não muda; o da IA incluída é por clínica e chave', () => {
    expect(orgKeyContext(ORG, 'openai')).toBe(`ai:org:${ORG}:openai`)
    expect(includedKeyContext(ORG, INC_ID)).toBe(`ai:included:${ORG}:${INC_ID}`)
  })
})

describe('registro de usos (points)', () => {
  const table = {
    agent_turn: ['attend', 'ai_agent', null],
    agent_preview: ['attend', 'ai_agent', null],
    followup_turn: ['attend', 'ai_agent', null],
    conversation_classify: ['understand', 'ai_agent', null],
    promise_semantic: ['understand', 'ai_agent', null],
    jailbreak_detect: ['understand', 'ai_agent', null],
    memory_summarize: ['understand', 'ai_agent', null],
    kb_index: ['memory', 'ai_agent', 'embedding'],
    kb_search: ['memory', 'ai_agent', 'embedding'],
    audio_transcribe: ['media', 'ai_agent', 'transcription'],
    image_describe: ['media', 'ai_agent', null],
    improve_judge: ['improve', 'ai_agent', null],
    improve_distill: ['improve', 'ai_agent', null],
    assistant: ['team', 'internal_assistant', null],
    records_draft: ['team', 'ai_records', null],
    records_transcribe: ['team', 'ai_records', 'transcription'],
  }

  it('funções, usos na ordem, módulo e especialidade', () => {
    expect([...AI_ROLES]).toEqual(['attend', 'understand', 'memory', 'media', 'improve', 'team'])
    expect([...AI_POINTS]).toEqual(Object.keys(table))
    expect(
      Object.fromEntries(
        AI_POINTS.map((p) => [p, [POINTS[p].role, POINTS[p].module, POINTS[p].specialist]]),
      ),
    ).toEqual(table)
  })

  it.each(AI_POINTS)('%s: especialista só openai, google e custom', (point) => {
    const served = AI_PROVIDERS.filter((provider) => providerServes(point, provider))
    expect([...served].sort()).toEqual(
      POINTS[point].specialist ? ['custom', 'google', 'openai'] : [...AI_PROVIDERS].sort(),
    )
  })

  it('filterModels separa os modelos de cada especialidade', () => {
    const models = ['gpt-x', 'text-Embedding-3', 'Whisper-1', 'gpt-4o-transcribe']
    expect(filterModels('agent_turn', models)).toEqual(models)
    expect(filterModels('kb_search', models)).toEqual(['text-Embedding-3'])
    expect(filterModels('audio_transcribe', models)).toEqual(['Whisper-1', 'gpt-4o-transcribe'])
  })
})

describe('resolveAiChain', () => {
  it('pergunta ao banco exatamente pela clínica e pelo uso recebidos', async () => {
    const { db, rpc } = fakeDb([included()])
    await resolveAiChain(db, ORG, 'agent_turn', env())
    expect(rpc).toHaveBeenCalledWith('ai_config_for_call', { p_org: ORG, p_point: 'agent_turn' })
  })

  it('IA incluída e depois a da clínica, já decifradas, com a cota em centavos', async () => {
    expect(await resolve([own(), included()])).toEqual({
      ok: true,
      organizationId: ORG,
      point: 'agent_turn',
      moduleKey: 'ai_agent',
      allowanceUsdCents: 1234,
      steps: [includedStep, ownStep],
    })
  })

  it('minhas chaves primeiro: inverte', async () => {
    const first = { own_keys_first: true }
    expect(await resolve([included(first), own(first)])).toMatchObject({
      steps: [ownStep, includedStep],
    })
  })

  it('a escolha do uso vence o padrão da mesma fonte', async () => {
    const result = await resolve([own(), own({ origin: 'point', model: 'modelo-uso' })])
    expect(result).toMatchObject({ steps: [{ origin: 'point', model: 'modelo-uso' }] })
    expect(result.ok && result.steps).toHaveLength(1)
  })

  it('uso especialista ignora o padrão', async () => {
    expect(await resolve([own(), included()], env(), 'kb_search')).toEqual({
      ok: false,
      reason: 'not_configured',
    })
  })

  it('cota nula continua nula', async () => {
    expect(await resolve([included({ allowance_usd_cents: null })])).toMatchObject({
      allowanceUsdCents: null,
    })
  })

  it.each([
    ['desativada', { enabled: false }, 'own_key_disabled'],
    ['não validada', { validated: false }, 'not_validated'],
  ])('chave da clínica %s: degrau inutilizável, sem decifrar', async (_, extra, reason) => {
    const result = await resolve([own(extra), included()])
    expect(result).toMatchObject({
      ok: true,
      steps: [includedStep, { usable: false, source: 'own', reason }],
    })
    expect(JSON.stringify(result)).not.toContain(ORG_KEY)
  })

  it('cifrado de outra clínica: a própria fica key_unreadable e a incluída continua', async () => {
    const result = await resolve([own({ api_key_ciphertext: orgCipher(OTHER_ORG) }), included()])
    expect(result).toMatchObject({
      ok: true,
      steps: [includedStep, { usable: false, source: 'own', reason: 'key_unreadable' }],
    })
    expect(JSON.stringify(result)).not.toContain(ORG_KEY)
  })

  it.each([
    ['desativada', { enabled: false }],
    ['não validada', { validated: false }],
    ['cifrada para outra clínica', { api_key_ciphertext: includedCipher(OTHER_ORG) }],
    ['cifrada para outra chave', { api_key_ciphertext: includedCipher(ORG, OWN_ID) }],
    ['sem cifrado', { api_key_ciphertext: null }],
  ])('IA incluída %s é pulada, com aviso sem segredo', async (_, extra) => {
    const logs = spyLogs()
    const result = await resolve([included(extra), own()])
    expect(result).toMatchObject({ ok: true, steps: [ownStep] })
    expect(result.ok && result.steps).toHaveLength(1)
    for (const secret of [INCLUDED_KEY, ORG_KEY, 'v1.']) {
      expect(written(logs)).not.toContain(secret)
    }
  })

  it('nunca usa OPENAI_API_KEY do ambiente', async () => {
    spyLogs()
    const result = await resolve(
      [included({ api_key_ciphertext: null })],
      env({ APP_ENCRYPTION_KEY: MASTER, OPENAI_API_KEY: ENV_KEY }),
    )
    expect(result).toEqual({ ok: false, reason: 'not_configured' })
  })

  it('a chave incluída nunca vai ao endereço da clínica', async () => {
    const custom = own({
      provider: 'custom',
      base_url: 'https://clinica.exemplo.com/v1',
      api_key_ciphertext: encryptSecret(ORG_KEY, MASTER, orgKeyContext(ORG, 'custom')),
    })
    expect(await resolve([custom, included()])).toMatchObject({
      steps: [
        includedStep,
        { ...ownStep, provider: 'custom', baseUrl: 'https://clinica.exemplo.com/v1' },
      ],
    })
  })

  it('sem APP_ENCRYPTION_KEY nada vira degrau utilizável e o log fica limpo', async () => {
    const logs = spyLogs()
    const cipher = orgCipher()
    const result = await resolve(
      [own({ api_key_ciphertext: cipher }), included()],
      env({ OPENAI_API_KEY: ENV_KEY }),
    )
    expect(result).toMatchObject({
      steps: [{ usable: false, source: 'own', reason: 'key_unreadable' }],
    })
    for (const secret of [cipher, ORG_KEY, INCLUDED_KEY, ENV_KEY]) {
      expect(written(logs)).not.toContain(secret)
    }
  })

  it.each(['org_inactive', 'module_off', 'not_configured'])(
    'status %s do banco vira o motivo, sem degraus',
    async (status) => {
      const result = await resolve([
        row({ status, source: null, origin: null, provider: null, model: null }),
      ])
      expect(result).toEqual({ ok: false, reason: status })
    },
  )
})

describe('resolveAiChain: degrau do agente (2.9)', () => {
  const AGENT = 'd0000000-0000-4000-8000-000000000009'
  const agentRow = own({ origin: 'agent', model: 'modelo-do-agente' })
  const db = () => {
    const rpc = vi.fn(async (name: string) => ({
      data: name === 'ai_agent_candidate' ? [agentRow] : [own()],
      error: null,
    }))
    return { rpc, db: { rpc } as unknown as SupabaseClient }
  }

  it('com agente, o uso de conversa lê a versão publicada e usa o modelo dele', async () => {
    const fake = db()
    const result = await resolveAiChain(fake.db, ORG, 'agent_turn', env(), AGENT)
    expect(fake.rpc).toHaveBeenCalledWith('ai_agent_candidate', { p_org: ORG, p_agent: AGENT })
    expect(result).toMatchObject({
      ok: true,
      steps: [{ origin: 'agent', model: 'modelo-do-agente' }],
    })
  })

  it('outros usos ignoram o agente', async () => {
    const fake = db()
    await resolveAiChain(fake.db, ORG, 'conversation_classify', env(), AGENT)
    expect(fake.rpc).toHaveBeenCalledTimes(1)
  })
})
