// Convite por e-mail (1.12): quando o envio falha DEPOIS de o link novo existir (o anterior já
// foi cancelado), a tela recebe o link novo. Sem isso ela ofereceria para copiar o link morto.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emailIntakeLink } from '@/lib/patients/intake-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'

const spies = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ data: null, error: null })),
  send: vi.fn(),
  patient: vi.fn(),
}))
vi.mock('@/lib/tenancy/write-org', () => ({
  getOrgForWrite: async () => ({
    org: { id: ORG, name: 'Clínica Sol', locale: 'pt-PT', timezone: 'Europe/Lisbon' },
    refusal: null,
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('@/lib/auth/origin', () => ({ canonicalOrigin: () => 'https://app.teste' }))
vi.mock('@/lib/email/send', () => ({ sendEmail: spies.send }))
vi.mock('@/lib/email/settings', () => ({ getEmailConfig: async () => ({}) }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      maybeSingle: spies.patient,
    }
    return { rpc: spies.rpc, from: () => query }
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  spies.patient.mockResolvedValue({
    data: {
      full_name: 'Maria Silva',
      preferred_name: null,
      phone_e164: null,
      email: 'maria@teste.local',
    },
    error: null,
  })
})

describe('emailIntakeLink', () => {
  it('envio que falha devolve o link novo, que continua valendo', async () => {
    spies.send.mockResolvedValueOnce({ ok: false, error: 'provider_error' })
    const result = await emailIntakeLink(ORG, ID, 'Olá {link}')
    expect(result).toEqual({
      ok: false,
      error: 'emailFailed',
      url: expect.stringMatching(/^https:\/\/app\.teste\/c\/[A-Za-z0-9_-]{43}$/),
    })
  })

  it('o destinatário é o e-mail da ficha', async () => {
    spies.send.mockResolvedValueOnce({ ok: true, id: 'x' })
    expect((await emailIntakeLink(ORG, ID, 'Olá {link}')).ok).toBe(true)
    expect(spies.send.mock.calls[0][0].to).toBe('maria@teste.local')
  })

  it('sem e-mail na ficha não cria link', async () => {
    spies.patient.mockResolvedValueOnce({
      data: { full_name: 'Maria', preferred_name: null, phone_e164: null, email: null },
      error: null,
    })
    expect(await emailIntakeLink(ORG, ID, 'Olá {link}')).toEqual({
      ok: false,
      error: 'emailUnavailable',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })
})
