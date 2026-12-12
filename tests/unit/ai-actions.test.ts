// Ordem de segurança das ações de IA da clínica: quem prova que a pessoa é Administrador(a) é o
// banco, com a sessão dela, ANTES de o service_role ler o cifrado; e a chave nunca volta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { testPlatformAiCredential } from '@/lib/admin/ai-actions'
import * as ai from '@/lib/ai/actions'
import { orgKeyContext } from '@/lib/ai/catalog'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const KEY = 'chave-ok-segredo-1234567890'
const BAD = 'chave-ma-segredo-1234567890'
const ENC = 'dGVzdGUtZTJlLWNoYXZlLWZhbHNhLTMyLWJ5dGVzISE='

const spies = vi.hoisted(() => ({
  calls: [] as string[],
  rpc: vi.fn(),
  readOrg: vi.fn(),
  logError: vi.fn(),
  admin: vi.fn(),
  readPlatform: vi.fn(),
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
vi.mock('@/lib/supabase/ai-secrets', () => ({
  readAiSecret: spies.readOrg,
  readPlatformAiSecret: spies.readPlatform,
}))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.logError }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

type Reply = { data?: unknown; error?: { code?: string; message: string } | null }
let replies: Record<string, Reply>

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const saveForm = (apiKey: string) => form({ provider: 'openai', apiKey, baseUrl: '', terms: 'on' })
const stored = (apiKey: string, orgId = ORG) =>
  spies.readOrg.mockImplementation(async () => {
    spies.calls.push('secret')
    const cipher = encryptSecret(apiKey, ENC, orgKeyContext(orgId, 'openai'))
    return { data: [{ api_key_ciphertext: cipher, base_url: null }], error: null }
  })
const argsOf = (fn: string) => spies.rpc.mock.calls.find((c) => c[0] === fn)?.[1]

beforeEach(() => {
  vi.stubEnv('APP_ENCRYPTION_KEY', ENC)
  vi.stubEnv('AI_TRANSPORT', 'fake')
  replies = { allow_ai_key_test: { data: true } }
  spies.calls.length = 0
  spies.logError.mockReset()
  spies.readOrg.mockReset()
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (fn: string) => {
    spies.calls.push(fn)
    return { data: null, error: null, ...replies[fn] }
  })
  stored(KEY)
})

describe('testAiCredential', () => {
  it('pergunta ao banco antes de ler o cifrado, testa e grava o resultado', async () => {
    expect(await ai.testAiCredential(ORG, 'openai')).toEqual({ ok: true })
    expect(spies.calls).toEqual(['allow_ai_key_test', 'secret', 'record_ai_credential_test'])
    expect(argsOf('allow_ai_key_test')).toEqual({ p_org: ORG })
    expect(spies.readOrg).toHaveBeenCalledWith(ORG, 'openai')
    expect(argsOf('record_ai_credential_test')).toEqual({
      p_org: ORG,
      p_provider: 'openai',
      p_status: 'ok',
    })
  })

  it('chave recusada pelo provedor: invalidKey, registrada, sem devolver a chave', async () => {
    stored(BAD)
    expect(await ai.testAiCredential(ORG, 'openai')).toEqual({ ok: false, error: 'invalidKey' })
    expect(argsOf('record_ai_credential_test')).toMatchObject({ p_status: 'invalid_key' })
  })

  it.each<[string, Reply, string]>([
    ['não é Administrador(a)', { error: { code: '42501', message: 'forbidden' } }, 'forbidden'],
    ['passou do limite da hora', { data: false }, 'testLimit'],
    ['o banco falhou', { error: { code: 'XX000', message: 'boom' } }, 'generic'],
  ])('recusado (%s): o cifrado nem é lido', async (_, reply, error) => {
    replies.allow_ai_key_test = reply
    expect(await ai.testAiCredential(ORG, 'openai')).toEqual({ ok: false, error })
    expect(spies.readOrg).not.toHaveBeenCalled()
    expect(spies.calls).toEqual(['allow_ai_key_test'])
  })

  it('cifrado de outra clínica não abre: encryptionKey, sem registrar teste', async () => {
    stored(KEY, OTHER)
    expect(await ai.testAiCredential(ORG, 'openai')).toEqual({ ok: false, error: 'encryptionKey' })
    expect(spies.calls).not.toContain('record_ai_credential_test')
  })
})

describe('testPlatformAiCredential', () => {
  it('quem não é da plataforma: o cifrado nem é lido', async () => {
    spies.admin.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(testPlatformAiCredential('openai')).rejects.toThrow('NEXT_REDIRECT')
    expect(spies.readPlatform).not.toHaveBeenCalled()
  })
})

describe('saveAiCredential', () => {
  it('cifra com o contexto da clínica ativa e manda só o final em claro', async () => {
    expect(await ai.saveAiCredential(ORG, null, saveForm(KEY))).toEqual({ ok: true })
    const args = argsOf('save_ai_credential') as Record<string, string>
    expect(args).toMatchObject({
      p_org: ORG,
      p_provider: 'openai',
      p_last4: '7890',
      p_base_url: null,
      p_terms_ack: true,
    })
    expect(JSON.stringify(args)).not.toContain(KEY)
    expect(decryptSecret(args.p_ciphertext, ENC, orgKeyContext(ORG, 'openai'))).toBe(KEY)
    expect(() => decryptSecret(args.p_ciphertext, ENC, orgKeyContext(OTHER, 'openai'))).toThrow()
    expect(spies.readOrg).not.toHaveBeenCalled()
  })

  it('chave vazia mantém a guardada', async () => {
    await ai.saveAiCredential(ORG, null, saveForm(''))
    expect(argsOf('save_ai_credential')).toMatchObject({ p_ciphertext: null })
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

describe('a chave nunca volta', () => {
  it('nenhum retorno das seis ações contém a chave', async () => {
    const results = [
      await ai.saveAiCredential(ORG, null, saveForm(KEY)),
      await ai.setAiCredentialEnabled(ORG, 'openai', true),
      await ai.testAiCredential(ORG, 'openai'),
      await ai.setAiPointModel(
        ORG,
        null,
        form({ point: 'attendance', provider: 'openai', model: 'modelo-teste' }),
      ),
      await ai.resetAiPointModel(ORG, 'attendance'),
      await ai.deleteAiCredential(ORG, 'openai'),
    ]
    expect(JSON.stringify(results)).not.toContain('segredo')
  })
})
