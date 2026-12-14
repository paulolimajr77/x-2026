// Ordem de segurança das ações de IA (clínica e plataforma): quem prova que a pessoa pode é o
// banco, com a sessão dela, ANTES de o service_role ler o cifrado; e a chave nunca volta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as platform from '@/lib/admin/ai-actions'
import * as ai from '@/lib/ai/actions'
import { includedKeyContext, orgKeyContext } from '@/lib/ai/catalog'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const CRED = 'c0000000-0000-4000-8000-000000000001'
const KEY = 'chave-ok-segredo-1234567890'
const BAD = 'chave-ma-segredo-1234567890'
const ENC = 'dGVzdGUtZTJlLWNoYXZlLWZhbHNhLTMyLWJ5dGVzISE='
const MODELS = ['modelo-a', 'modelo-b', 'text-embedding-teste', 'whisper-teste']

const spies = vi.hoisted(() => ({
  calls: [] as string[],
  rpc: vi.fn(),
  service: vi.fn(),
  logError: vi.fn(),
  admin: vi.fn(),
}))
vi.mock('@/lib/admin/guard', () => ({ requirePlatformAdmin: spies.admin }))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({ id: 'b0000000-0000-4000-8000-00000000000b' }),
}))
vi.mock('@/lib/auth/guards', () => ({
  getActiveOrg: async () => ({ id: 'b0000000-0000-4000-8000-00000000000b' }),
  checkPermission: async () => ({ allowed: true, scope: 'team' }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
  createSupabaseServerClient: async () => ({ rpc: spies.rpc }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({ rpc: spies.service }),
}))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.logError }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

type Reply = {
  data?: unknown
  error?: { code?: string; message: string; details?: string } | null
}
let replies: Record<string, Reply>

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const keyForm = (apiKey: string, extra: Record<string, string> = {}) =>
  form({ id: '', label: 'Principal', provider: 'openai', apiKey, baseUrl: '', ...extra })
const saveForm = (apiKey: string, extra: Record<string, string> = {}) =>
  keyForm(apiKey, { terms: 'on', ...extra })
/** O cifrado que o service_role devolve (IA da clínica ou incluída). */
const stored = (apiKey: string, context = orgKeyContext(ORG, 'openai')) =>
  spies.service.mockImplementation(async (fn: string) => {
    spies.calls.push(fn)
    const cipher = encryptSecret(apiKey, ENC, context)
    return {
      data: [{ api_key_ciphertext: cipher, base_url: null, provider: 'openai' }],
      error: null,
    }
  })
const argsOf = (fn: string) =>
  spies.rpc.mock.calls.find((c) => c[0] === fn)?.[1] as Record<string, unknown> | undefined

beforeEach(() => {
  vi.stubEnv('APP_ENCRYPTION_KEY', ENC)
  vi.stubEnv('AI_TRANSPORT', 'fake')
  replies = { allow_ai_key_test: { data: true } }
  spies.calls.length = 0
  spies.logError.mockReset()
  spies.admin.mockReset()
  spies.service.mockReset()
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (fn: string) => {
    spies.calls.push(fn)
    return { data: null, error: null, ...replies[fn] }
  })
  stored(KEY)
})

describe('testAiCredential', () => {
  it('pergunta ao banco antes de ler o cifrado, testa e grava o resultado e os modelos', async () => {
    expect(await ai.testAiCredential(ORG, CRED)).toMatchObject({ ok: true })
    expect(spies.calls).toEqual([
      'allow_ai_key_test',
      'ai_credential_secret',
      'record_ai_credential_test',
    ])
    expect(argsOf('allow_ai_key_test')).toEqual({ p_org: ORG })
    expect(spies.service).toHaveBeenCalledWith('ai_credential_secret', { p_org: ORG, p_id: CRED })
    expect(argsOf('record_ai_credential_test')).toEqual({
      p_org: ORG,
      p_id: CRED,
      p_status: 'ok',
      p_models: MODELS,
    })
  })

  it('chave recusada pelo provedor: invalidKey, registrada, sem devolver a chave', async () => {
    stored(BAD)
    expect(await ai.testAiCredential(ORG, CRED)).toEqual({ ok: false, error: 'invalidKey' })
    expect(argsOf('record_ai_credential_test')).toMatchObject({ p_status: 'invalid_key' })
  })

  it.each<[string, Reply, string]>([
    ['não é Administrador(a)', { error: { code: '42501', message: 'forbidden' } }, 'forbidden'],
    ['passou do limite da hora', { data: false }, 'testLimit'],
    ['o banco falhou', { error: { code: 'XX000', message: 'boom' } }, 'generic'],
  ])('recusado (%s): o cifrado nem é lido', async (_, reply, error) => {
    replies.allow_ai_key_test = reply
    expect(await ai.testAiCredential(ORG, CRED)).toEqual({ ok: false, error })
    expect(spies.service).not.toHaveBeenCalled()
    expect(spies.calls).toEqual(['allow_ai_key_test'])
  })

  it('cifrado de outra clínica não abre: encryptionKey, sem registrar teste', async () => {
    stored(KEY, orgKeyContext(OTHER, 'openai'))
    expect(await ai.testAiCredential(ORG, CRED)).toEqual({ ok: false, error: 'encryptionKey' })
    expect(spies.calls).not.toContain('record_ai_credential_test')
  })
})

describe('saveAiCredential', () => {
  it('nova: cifra com o contexto da clínica ativa e manda só o final em claro', async () => {
    expect(await ai.saveAiCredential(ORG, null, saveForm(KEY))).toMatchObject({ ok: true })
    const args = argsOf('save_ai_credential') as Record<string, string>
    expect(args).toMatchObject({
      p_org: ORG,
      p_id: null,
      p_label: 'Principal',
      p_provider: 'openai',
      p_last4: '7890',
      p_base_url: null,
      p_terms_ack: true,
    })
    expect(JSON.stringify(args)).not.toContain(KEY)
    expect(decryptSecret(args.p_ciphertext, ENC, orgKeyContext(ORG, 'openai'))).toBe(KEY)
    expect(() => decryptSecret(args.p_ciphertext, ENC, orgKeyContext(OTHER, 'openai'))).toThrow()
    expect(spies.service).not.toHaveBeenCalled()
  })

  it('existente: manda o id, o nome sem espaços nas pontas e, sem chave, mantém a guardada', async () => {
    await ai.saveAiCredential(ORG, null, saveForm('', { id: CRED, label: '  Reserva  ' }))
    expect(argsOf('save_ai_credential')).toMatchObject({
      p_id: CRED,
      p_label: 'Reserva',
      p_ciphertext: null,
    })
  })

  it.each(['', '   ', 'x'.repeat(61)])('nome "%s" recusado antes do banco', async (label) => {
    expect(await ai.saveAiCredential(ORG, null, saveForm(KEY, { label }))).toEqual({
      ok: false,
      error: 'invalidLabel',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('id que não é uuid não chega ao banco', async () => {
    const result = await ai.saveAiCredential(ORG, null, saveForm(KEY, { id: 'openai' }))
    expect(result.ok).toBe(false)
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['label_taken', 'labelTaken'],
    ['credential_not_found', 'credentialNotFound'],
  ])('banco responde %s: %s', async (message, error) => {
    replies.save_ai_credential = { error: { code: '22023', message } }
    expect(await ai.saveAiCredential(ORG, null, saveForm(KEY))).toEqual({ ok: false, error })
  })

  it('erro do banco: genérico, sem a chave no retorno nem no log', async () => {
    replies.save_ai_credential = { error: { code: 'XX000', message: 'boom' } }
    const result = await ai.saveAiCredential(ORG, null, saveForm(KEY))
    expect(result).toEqual({ ok: false, error: 'generic' })
    expect(spies.logError).toHaveBeenCalled()
    expect(JSON.stringify(spies.logError.mock.calls)).not.toContain(KEY)
  })

  it('sem APP_ENCRYPTION_KEY nada é gravado', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', '')
    expect(await ai.saveAiCredential(ORG, null, saveForm(KEY))).toEqual({
      ok: false,
      error: 'encryptionKey',
    })
    expect(spies.calls).not.toContain('save_ai_credential')
  })
})

describe('excluir, modelo padrão, modelo por uso e ordem', () => {
  it('excluir chave em uso devolve onde ela é usada', async () => {
    replies.delete_ai_credential = {
      error: { code: 'P0L40', message: 'credential_in_use', details: 'default,agent_turn' },
    }
    expect(await ai.deleteAiCredential(ORG, CRED)).toEqual({
      ok: false,
      error: 'credentialInUse',
      uses: ['default', 'agent_turn'],
    })
    expect(argsOf('delete_ai_credential')).toEqual({ p_org: ORG, p_id: CRED })
  })

  it('ligar/desligar manda o id', async () => {
    await ai.setAiCredentialEnabled(ORG, CRED, false)
    expect(argsOf('set_ai_credential_enabled')).toEqual({
      p_org: ORG,
      p_id: CRED,
      p_enabled: false,
    })
  })

  it('padrão da clínica: grava; credencial vazia remove', async () => {
    await ai.setAiDefaultModel(ORG, null, form({ credentialId: CRED, model: 'modelo-a' }))
    expect(argsOf('set_ai_default_model')).toEqual({
      p_org: ORG,
      p_credential: CRED,
      p_model: 'modelo-a',
    })
    spies.rpc.mockClear()
    await ai.setAiDefaultModel(ORG, null, form({ credentialId: '', model: '' }))
    expect(argsOf('set_ai_default_model')).toMatchObject({ p_org: ORG, p_credential: null })
  })

  it('modelo por uso: id da chave; provedor sem a especialidade vira providerNotSupported', async () => {
    const data = { point: 'kb_index', credentialId: CRED, model: 'modelo-a' }
    await ai.setAiPointModel(ORG, null, form(data))
    expect(argsOf('set_ai_point_model')).toEqual({
      p_org: ORG,
      p_point: 'kb_index',
      p_credential: CRED,
      p_model: 'modelo-a',
    })
    replies.set_ai_point_model = { error: { code: '22023', message: 'provider_not_supported' } }
    expect(await ai.setAiPointModel(ORG, null, form(data))).toEqual({
      ok: false,
      error: 'providerNotSupported',
    })
  })

  it.each([
    ['uso antigo', { point: 'attendance', credentialId: CRED, model: 'modelo-a' }],
    ['credencial que não é uuid', { point: 'agent_turn', credentialId: 'openai', model: 'm' }],
    ['modelo fora do formato', { point: 'agent_turn', credentialId: CRED, model: 'com espaço' }],
  ])('%s não chega ao banco', async (_, data) => {
    expect((await ai.setAiPointModel(ORG, null, form(data))).ok).toBe(false)
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('voltar ao padrão e "minhas chaves primeiro"', async () => {
    await ai.resetAiPointModel(ORG, 'kb_search')
    expect(argsOf('reset_ai_point_model')).toEqual({ p_org: ORG, p_point: 'kb_search' })
    await ai.setAiOwnKeysFirst(ORG, true)
    expect(argsOf('set_ai_own_keys_first')).toEqual({ p_org: ORG, p_value: true })
  })

  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])('%s: os erros novos têm texto', (_, messages) => {
    const errors = messages.aiSettings.errors as Record<string, string>
    for (const key of ['invalidLabel', 'labelTaken', 'providerNotSupported']) {
      expect(errors[key], key).toBeTruthy()
    }
  })
})

describe('ações da plataforma (IA incluída)', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['save', () => platform.savePlatformAiCredential(ORG, null, keyForm(KEY))],
    ['enabled', () => platform.setPlatformAiCredentialEnabled(ORG, CRED, false)],
    ['delete', () => platform.deletePlatformAiCredential(ORG, CRED)],
    ['test', () => platform.testPlatformAiCredential(ORG, CRED)],
    [
      'choice',
      () =>
        platform.setPlatformAiChoice(
          ORG,
          null,
          form({ point: '', credentialId: CRED, model: 'modelo-a' }),
        ),
    ],
  ])('%s: quem não é da plataforma não grava nem lê o cifrado', async (_, call) => {
    spies.admin.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(call()).rejects.toThrow('NEXT_REDIRECT')
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.service).not.toHaveBeenCalled()
  })

  it('clínica que não é uuid não chega ao banco', async () => {
    expect(await platform.deletePlatformAiCredential('x', CRED)).toMatchObject({ ok: false })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('chave nova: sorteia o id antes de cifrar, com o contexto da clínica e do id', async () => {
    expect(await platform.savePlatformAiCredential(ORG, null, keyForm(KEY))).toMatchObject({
      ok: true,
    })
    const args = argsOf('platform_save_ai_credential') as Record<string, string>
    expect(args).toMatchObject({
      p_org: ORG,
      p_label: 'Principal',
      p_provider: 'openai',
      p_last4: '7890',
      p_base_url: null,
    })
    expect(args.p_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(JSON.stringify(args)).not.toContain(KEY)
    const open = (org: string, id: string) =>
      decryptSecret(args.p_ciphertext, ENC, includedKeyContext(org, id))
    expect(open(ORG, args.p_id)).toBe(KEY)
    expect(() => open(OTHER, args.p_id)).toThrow()
    expect(() => open(ORG, CRED)).toThrow()
  })

  it('chave existente sem chave nova: mantém o id e não manda cifrado', async () => {
    await platform.savePlatformAiCredential(ORG, null, keyForm('', { id: CRED }))
    expect(argsOf('platform_save_ai_credential')).toMatchObject({
      p_id: CRED,
      p_ciphertext: null,
    })
  })

  it('testar: lê o cifrado daquela clínica e registra status e modelos', async () => {
    stored(KEY, includedKeyContext(ORG, CRED))
    expect(await platform.testPlatformAiCredential(ORG, CRED)).toMatchObject({ ok: true })
    expect(spies.service).toHaveBeenCalledWith('platform_ai_credential_secret', {
      p_org: ORG,
      p_id: CRED,
    })
    expect(argsOf('platform_record_ai_test')).toEqual({
      p_org: ORG,
      p_id: CRED,
      p_status: 'ok',
      p_models: MODELS,
    })
  })

  it('testar: cifrado de outra clínica não abre', async () => {
    stored(KEY, includedKeyContext(OTHER, CRED))
    expect(await platform.testPlatformAiCredential(ORG, CRED)).toEqual({
      ok: false,
      error: 'encryptionKey',
    })
    expect(spies.calls).not.toContain('platform_record_ai_test')
  })

  it('escolha: uso vazio é o padrão; credencial vazia remove', async () => {
    const choose = (point: string, credentialId: string, model: string) =>
      platform.setPlatformAiChoice(ORG, null, form({ point, credentialId, model }))
    // Desde a 2.7 escolher pede preço cadastrado e uma chamada de verificação.
    stored(KEY, includedKeyContext(ORG, CRED))
    replies.platform_list_ai_prices = { data: [{ provider: 'openai', model: 'modelo-a' }] }
    await choose('', CRED, 'modelo-a')
    expect(argsOf('platform_set_ai_choice')).toEqual({
      p_org: ORG,
      p_point: null,
      p_credential: CRED,
      p_model: 'modelo-a',
      p_verified: true,
    })
    spies.rpc.mockClear()
    await choose('kb_index', '', '')
    expect(argsOf('platform_set_ai_choice')).toMatchObject({
      p_point: 'kb_index',
      p_credential: null,
    })
  })
})

describe('a chave nunca volta', () => {
  it('nenhum retorno das ações contém a chave', async () => {
    const choice = form({ point: 'agent_turn', credentialId: CRED, model: 'modelo-teste' })
    const results = [
      await ai.saveAiCredential(ORG, null, saveForm(KEY)),
      await ai.setAiCredentialEnabled(ORG, CRED, true),
      await ai.testAiCredential(ORG, CRED),
      await ai.setAiDefaultModel(ORG, null, choice),
      await ai.setAiPointModel(ORG, null, choice),
      await ai.resetAiPointModel(ORG, 'agent_turn'),
      await ai.setAiOwnKeysFirst(ORG, false),
      await ai.deleteAiCredential(ORG, CRED),
      await platform.savePlatformAiCredential(ORG, null, keyForm(KEY)),
      await platform.testPlatformAiCredential(ORG, CRED),
    ]
    expect(JSON.stringify(results)).not.toContain('segredo')
  })
})

describe('Testar resposta', () => {
  it('acima do teto por hora: testLimit, sem chamar o modelo', async () => {
    replies.is_clinic_admin = { data: true }
    replies.allow_ai_key_test = { data: false }
    expect(await ai.testAiReply(ORG)).toEqual({ ok: false, error: 'testLimit' })
    expect(spies.service).not.toHaveBeenCalled()
  })

  it('quem não é administrador: forbidden, sem gastar um teste', async () => {
    replies.is_clinic_admin = { data: false }
    expect(await ai.testAiReply(ORG)).toEqual({ ok: false, error: 'forbidden' })
    expect(spies.calls).toEqual(['is_clinic_admin'])
  })
})
