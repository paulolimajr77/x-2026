// Aceite do pedido de dados na ficha (1.47b): revogar o consentimento e ler o texto aceito.
// Mesma regra das outras ações do arquivo: clínica da tela, patients.edit, entrada validada antes do
// banco e erro do banco traduzido.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatInstant } from '@/lib/dates'
import { getConsentDetail, revokeConsent } from '@/lib/patients/intake-actions'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const CONSENT = 'e0000000-0000-4000-8000-00000000000e'

const db = vi.hoisted(() => ({ rpc: vi.fn(), permission: vi.fn(), audited: vi.fn(), log: vi.fn() }))

vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    name: 'Clínica B',
    country: 'PT',
    currency: 'EUR',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: db.permission }))
vi.mock('@/lib/observability/log-error', () => ({ logError: db.log }))
vi.mock('@/lib/email/send', () => ({ sendEmail: vi.fn() }))
vi.mock('@/lib/email/settings', () => ({ getEmailConfig: async () => ({}) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: db.audited,
  createSupabaseServerClient: vi.fn(),
  createSupabaseEphemeralClient: vi.fn(),
  getSessionUser: async () => ({ id: 'u' }),
}))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  db.permission.mockResolvedValue({ allowed: true, scope: 'team' })
  db.rpc.mockResolvedValue({ data: null, error: null })
  db.audited.mockResolvedValue({ rpc: db.rpc })
})

const REASON = 'Pediu para retirar'
const known = (key: string) => {
  for (const messages of [ptBR, ptPT]) expect(messages.patients.intake.errors).toHaveProperty(key)
}

describe('revokeConsent', () => {
  it('chama o banco com a clínica da tela e o motivo aparado', async () => {
    expect(await revokeConsent(ORG, CONSENT, `  ${REASON}  `)).toEqual({ ok: true, error: null })
    expect(db.permission).toHaveBeenCalledWith('patients.edit')
    expect(db.rpc).toHaveBeenCalledWith('revoke_patient_consent', {
      p_org: ORG,
      p_consent_id: CONSENT,
      p_reason: REASON,
    })
  })

  it.each([
    ['id que não é uuid', 'x', REASON, 'consentNotFound'],
    ['motivo curto', CONSENT, 'abc', 'invalidReason'],
    ['motivo só com espaços', CONSENT, '        ', 'invalidReason'],
    ['motivo longo', CONSENT, 'x'.repeat(201), 'invalidReason'],
  ])('%s: recusado antes do banco', async (_name, id, reason, error) => {
    expect(await revokeConsent(ORG, id, reason)).toEqual({ ok: false, error })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('sem patients.edit: forbidden, sem chamar o banco', async () => {
    db.permission.mockResolvedValue({ allowed: false, scope: 'team' })
    expect(await revokeConsent(ORG, CONSENT, REASON)).toEqual({ ok: false, error: 'forbidden' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('tela de outra clínica é recusada antes do banco', async () => {
    expect(await revokeConsent(OTHER, CONSENT, REASON)).toEqual({
      ok: false,
      error: 'clinicChanged',
    })
    expect(db.audited).not.toHaveBeenCalled()
  })

  it.each([
    { message: 'forbidden', code: '42501', error: 'forbidden' },
    { message: 'consent_not_found', code: 'P0001', error: 'consentNotFound' },
    { message: 'already_revoked', code: 'P0001', error: 'alreadyRevoked' },
    { message: 'invalid_reason', code: 'P0001', error: 'invalidReason' },
    { message: 'boom', code: 'XX000', error: 'generic' },
  ])('erro do banco $message vira $error', async ({ message, code, error }) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } })
    expect(await revokeConsent(ORG, CONSENT, REASON)).toEqual({ ok: false, error })
    known(error)
    expect(db.log).toHaveBeenCalledTimes(error === 'generic' ? 1 : 0)
  })
})

describe('getConsentDetail', () => {
  const dbRow = {
    text_version: 'provisorio-1',
    text_shown: 'Texto mostrado\n\nProvisório',
    locale: 'pt-PT',
    page_path: '/c/abc',
    ip: '203.0.113.7',
    user_agent: 'Mozilla/5.0',
    accepted_at: '2026-12-05T15:30:00Z',
    revoked_at: null,
    revoke_reason: null,
  }

  it('chama patient_consent_detail e devolve o texto e as datas no fuso da clínica', async () => {
    db.rpc.mockResolvedValue({ data: [dbRow], error: null })
    expect(await getConsentDetail(ORG, CONSENT)).toEqual({
      ok: true,
      error: null,
      detail: {
        textVersion: 'provisorio-1',
        textShown: 'Texto mostrado\n\nProvisório',
        locale: 'pt-PT',
        pagePath: '/c/abc',
        ip: '203.0.113.7',
        userAgent: 'Mozilla/5.0',
        acceptedAtText: formatInstant('2026-12-05T15:30:00Z', 'pt-PT', 'Europe/Lisbon', 'dateTime'),
        revokedAtText: null,
        revokeReason: null,
      },
    })
    expect(db.permission).toHaveBeenCalledWith('patients.edit')
    expect(db.rpc).toHaveBeenCalledWith('patient_consent_detail', {
      p_org: ORG,
      p_consent_id: CONSENT,
    })
  })

  it('aceite revogado traz a data da revogação e o motivo', async () => {
    db.rpc.mockResolvedValue({
      data: [{ ...dbRow, revoked_at: '2026-12-09T09:00:00Z', revoke_reason: REASON }],
      error: null,
    })
    const res = await getConsentDetail(ORG, CONSENT)
    if (!res.ok) throw new Error('esperava ok')
    expect(res.detail.revokedAtText).toBe(
      formatInstant('2026-12-09T09:00:00Z', 'pt-PT', 'Europe/Lisbon', 'dateTime'),
    )
    expect(res.detail.revokeReason).toBe(REASON)
  })

  it('id que não é uuid: não achado, sem chamar o banco', async () => {
    expect(await getConsentDetail(ORG, 'x')).toEqual({ ok: false, error: 'consentNotFound' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('sem patients.edit: forbidden, sem chamar o banco', async () => {
    db.permission.mockResolvedValue({ allowed: false, scope: 'team' })
    expect(await getConsentDetail(ORG, CONSENT)).toEqual({ ok: false, error: 'forbidden' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('tela de outra clínica é recusada antes do banco', async () => {
    expect(await getConsentDetail(OTHER, CONSENT)).toEqual({ ok: false, error: 'clinicChanged' })
    expect(db.audited).not.toHaveBeenCalled()
  })

  it.each([
    { message: 'forbidden', code: '42501', error: 'forbidden' },
    { message: 'consent_not_found', code: 'P0001', error: 'consentNotFound' },
    { message: 'boom', code: 'XX000', error: 'generic' },
  ])('erro do banco $message vira $error', async ({ message, code, error }) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } })
    expect(await getConsentDetail(ORG, CONSENT)).toEqual({ ok: false, error })
  })
})
