// Envio pela página pública /c/<token> (1.12): sem sessão. O token só vira hash; o limite por IP
// vem antes de tudo; a clínica vem da linha do link; nada fora da lista branca chega ao banco; o
// token não aparece no registro de erros.
import { createHash } from 'node:crypto'
import { createTranslator } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INTAKE_CONSENT_VERSION } from '@/lib/patients/intake'
import { submitIntake } from '@/lib/patients/intake-public-actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  log: vi.fn(),
  ip: vi.fn(async (): Promise<string | undefined> => '203.0.113.7'),
  agent: { value: 'Mozilla/5.0 (teste)' as string | null },
}))
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({ rpc: spies.rpc }) }))
vi.mock('@/lib/auth/client-ip', () => ({ trustedClientIp: spies.ip }))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.log }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  headers: async () => {
    const h = new Headers()
    if (spies.agent.value !== null) h.set('user-agent', spies.agent.value)
    return h
  },
}))
// Tradutor de verdade sobre os catálogos, no idioma pedido: o texto gravado vem do servidor.
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
    createTranslator({
      locale,
      messages: locale === 'pt-BR' ? ptBR : ptPT,
      namespace,
    } as never),
}))

const TOKEN = 'A'.repeat(43)
const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex')
const OPEN = {
  state: 'open',
  clinic_name: 'Clínica Sol',
  country: 'PT',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
}
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const START = { ok: false, error: null, fieldErrors: {} }
const send = (values: Record<string, string>, token = TOKEN) =>
  submitIntake(token, START, form(values))

/** Respostas por função do banco. */
function database(answers: Record<string, { data?: unknown; error?: unknown }> = {}) {
  spies.rpc.mockImplementation(async (name: string) => {
    const defaults: Record<string, unknown> = {
      intake_rate_note: true,
      intake_link_lookup: [OPEN],
      intake_link_submit: null,
    }
    return { data: defaults[name], error: null, ...answers[name] }
  })
}
const called = () => spies.rpc.mock.calls.map(([name]) => name)

beforeEach(() => {
  vi.clearAllMocks()
  spies.agent.value = 'Mozilla/5.0 (teste)'
  spies.ip.mockResolvedValue('203.0.113.7')
  database()
})

describe('submitIntake', () => {
  it('token malformado não chega ao banco', async () => {
    expect((await send({ consent: 'on', city: 'Porto' }, 'curto')).error).toBe('link_invalid')
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('acima do limite do IP nada é consultado nem gravado', async () => {
    database({ intake_rate_note: { data: false } })
    expect((await send({ consent: 'on', city: 'Porto' })).error).toBe('rate_limited')
    expect(called()).toEqual(['intake_rate_note'])
    expect(spies.rpc).toHaveBeenCalledWith('intake_rate_note', {
      p_ip_sha256: sha('203.0.113.7'),
    })
  })

  it('sem IP confiável todos dividem a mesma conta', async () => {
    spies.ip.mockResolvedValueOnce(undefined)
    await send({ consent: 'on', city: 'Porto' })
    expect(spies.rpc).toHaveBeenCalledWith('intake_rate_note', { p_ip_sha256: sha('unknown') })
  })

  it('sem o consentimento não grava', async () => {
    expect((await send({ city: 'Porto' })).error).toBe('consent')
    expect(called()).not.toContain('intake_link_submit')
  })

  it('link que não está aberto devolve o motivo', async () => {
    database({ intake_link_lookup: { data: [{ ...OPEN, state: 'link_used' }] } })
    expect((await send({ consent: 'on', city: 'Porto' })).error).toBe('link_used')
    database({ intake_link_lookup: { data: [] } })
    expect((await send({ consent: 'on', city: 'Porto' })).error).toBe('link_invalid')
    expect(called()).not.toContain('intake_link_submit')
  })

  it('manda ao banco só o hash e a lista branca', async () => {
    const result = await send({
      consent: 'on',
      city: 'Porto',
      full_name: 'Outro',
      phone: '911111111',
      organization_id: 'x',
    })
    expect(result).toEqual({ ok: true, error: null, fieldErrors: {} })
    expect(spies.rpc).toHaveBeenCalledWith('intake_link_submit', {
      p_token_sha256: sha(TOKEN),
      p_data: { city: 'Porto' },
      p_consent: expect.objectContaining({ text_version: INTAKE_CONSENT_VERSION }),
    })
  })

  it('campo inválido volta para a tela sem gravar', async () => {
    const result = await send({ consent: 'on', tax_id: '111' })
    expect(result).toEqual({
      ok: false,
      error: 'review',
      fieldErrors: { tax_id: 'invalidTaxId' },
    })
    expect(called()).not.toContain('intake_link_submit')
  })

  it('consent_required do banco vira o erro consent', async () => {
    database({ intake_link_submit: { error: { message: 'consent_required', code: 'P0001' } } })
    expect((await send({ consent: 'on', city: 'Porto' })).error).toBe('consent')
  })

  it('traduz a recusa do banco', async () => {
    database({ intake_link_submit: { error: { message: 'link_used', code: 'P0001' } } })
    expect((await send({ consent: 'on', city: 'Porto' })).error).toBe('link_used')
  })

  it('erro desconhecido vira generic e o registro não leva token nem dado', async () => {
    database({
      intake_link_submit: { error: { message: 'boom Porto ' + TOKEN, code: 'XX000' } },
    })
    expect((await send({ consent: 'on', city: 'Porto' })).error).toBe('generic')
    const logged = JSON.stringify(
      spies.log.mock.calls.map(([error, ctx]) => [(error as Error).message, ctx]),
    )
    expect(logged).toContain('XX000')
    expect(logged).not.toContain(TOKEN)
    expect(logged).not.toContain('Porto')
  })
})

describe('registro do aceite (p_consent)', () => {
  const shown = (messages: typeof ptPT | typeof ptBR, country: 'PT' | 'BR') =>
    messages.intake.consent[country].replace('{clinic}', 'Clínica Sol') +
    '\n\n' +
    messages.intake.provisional
  const consentSent = () => {
    const call = spies.rpc.mock.calls.find(([name]) => name === 'intake_link_submit')
    return (call?.[1] as { p_consent: unknown } | undefined)?.p_consent
  }

  it('a versão do texto é provisória', () => {
    expect(INTAKE_CONSENT_VERSION).toBe('provisorio-1')
  })

  it('clínica de Portugal: texto PT, em pt-PT, com IP e navegador', async () => {
    expect((await send({ consent: 'on', city: 'Porto' })).ok).toBe(true)
    expect(consentSent()).toEqual({
      text_version: 'provisorio-1',
      text_shown: shown(ptPT, 'PT'),
      locale: 'pt-PT',
      ip: '203.0.113.7',
      user_agent: 'Mozilla/5.0 (teste)',
    })
  })

  it('clínica do Brasil: texto BR, em pt-BR', async () => {
    database({
      intake_link_lookup: { data: [{ ...OPEN, country: 'BR', locale: 'pt-BR' }] },
    })
    await send({ consent: 'on', city: 'Porto' })
    expect(consentSent()).toMatchObject({
      text_shown: shown(ptBR, 'BR'),
      locale: 'pt-BR',
    })
  })

  it('idioma desconhecido do link cai no padrão pt-BR', async () => {
    database({ intake_link_lookup: { data: [{ ...OPEN, country: 'BR', locale: 'en-US' }] } })
    await send({ consent: 'on', city: 'Porto' })
    expect(consentSent()).toMatchObject({ locale: 'pt-BR', text_shown: shown(ptBR, 'BR') })
  })

  it('o texto mostrado nunca vem do formulário', async () => {
    await send({
      consent: 'on',
      city: 'Porto',
      text_shown: 'forjado',
      consent_text: 'forjado',
      locale: 'en',
      ip: '1.1.1.1',
    })
    const sent = consentSent() as { text_shown: string; locale: string; ip: string }
    expect(sent.text_shown).toBe(shown(ptPT, 'PT'))
    expect(sent.locale).toBe('pt-PT')
    expect(sent.ip).toBe('203.0.113.7')
  })

  it('navegador com 600 caracteres é cortado em 512', async () => {
    spies.agent.value = 'u'.repeat(600)
    await send({ consent: 'on', city: 'Porto' })
    expect((consentSent() as { user_agent: string }).user_agent).toBe('u'.repeat(512))
  })

  it('sem navegador: user_agent nulo', async () => {
    spies.agent.value = null
    await send({ consent: 'on', city: 'Porto' })
    expect(consentSent()).toMatchObject({ user_agent: null })
  })

  it('sem IP confiável: ip nulo no aceite', async () => {
    spies.ip.mockResolvedValue(undefined)
    await send({ consent: 'on', city: 'Porto' })
    expect(consentSent()).toMatchObject({ ip: null })
  })
})
