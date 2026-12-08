// Envio pela página pública /c/<token> (1.12): sem sessão. O token só vira hash; o limite por IP
// vem antes de tudo; a clínica vem da linha do link; nada fora da lista branca chega ao banco; o
// token não aparece no registro de erros.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submitIntake } from '@/lib/patients/intake-public-actions'

const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  log: vi.fn(),
  ip: vi.fn(async (): Promise<string | undefined> => '203.0.113.7'),
}))
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({ rpc: spies.rpc }) }))
vi.mock('@/lib/auth/client-ip', () => ({ trustedClientIp: spies.ip }))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.log }))
vi.mock('server-only', () => ({}))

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
