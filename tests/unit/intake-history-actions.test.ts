// Histórico do pedido de dados (1.38), ações de servidor de lib/patients/intake-actions.ts:
// o canal vai para o banco (WhatsApp, Copiar e E-mail), canal inválido nem chega ao banco, e a
// leitura do histórico usa a clínica da tela, exige patients.edit e devolve o resumo.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatInstant } from '@/lib/dates'
import { createIntakeLink, emailIntakeLink, listIntakeHistory } from '@/lib/patients/intake-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const PATIENT = 'c0000000-0000-4000-8000-00000000000c'

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  permission: vi.fn(),
  sent: vi.fn(),
  audited: vi.fn(),
}))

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
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/email/send', () => ({ sendEmail: db.sent }))
vi.mock('@/lib/email/settings', () => ({ getEmailConfig: async () => ({}) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: db.audited,
  createSupabaseServerClient: vi.fn(),
  createSupabaseEphemeralClient: vi.fn(),
  getSessionUser: async () => ({ id: 'u' }),
}))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))

const patientRow = {
  full_name: 'Maria Link',
  preferred_name: null,
  phone_e164: '+351910000011',
  email: 'maria@teste.local',
}
const chain = () => {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'is']) q[m] = () => q
  q.maybeSingle = async () => ({ data: patientRow, error: null })
  return q
}

beforeEach(() => {
  vi.clearAllMocks()
  db.permission.mockResolvedValue({ allowed: true, scope: 'team' })
  db.rpc.mockResolvedValue({ data: null, error: null })
  db.sent.mockResolvedValue({ ok: true, id: 'x' })
  db.audited.mockResolvedValue({ rpc: db.rpc, from: chain })
})

const sha = expect.stringMatching(/^[0-9a-f]{64}$/)

describe('o painel diz o canal ao criar a ligação', () => {
  it.each(['whatsapp', 'copy'] as const)(
    '%s: create_intake_link recebe p_channel',
    async (channel) => {
      const res = await createIntakeLink(ORG, PATIENT, channel)
      expect(res.ok).toBe(true)
      expect(db.rpc).toHaveBeenCalledWith('create_intake_link', {
        p_org: ORG,
        p_patient_id: PATIENT,
        p_token_sha256: sha,
        p_channel: channel,
      })
    },
  )

  it('e-mail: a ação de e-mail grava o canal "email"', async () => {
    const res = await emailIntakeLink(ORG, PATIENT, 'Olá {link}')
    expect(res.ok).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith(
      'create_intake_link',
      expect.objectContaining({ p_channel: 'email' }),
    )
  })

  it.each(['sms', 'email', '', null, undefined])(
    'canal %j em createIntakeLink é recusado antes do banco',
    async (channel) => {
      const res = await createIntakeLink(ORG, PATIENT, channel as never)
      expect(res).toEqual({ ok: false, error: 'invalidChannel' })
      expect(db.rpc).not.toHaveBeenCalled()
    },
  )
})

describe('listIntakeHistory', () => {
  const rows = [
    {
      id: 'l2',
      channel: 'copy',
      status: 'open',
      created_at: '2026-12-08T10:00:00Z',
      created_by_name: 'Ana Admin',
      used_at: null,
      expires_at: '2026-12-15T10:00:00Z',
    },
    {
      id: 'l1',
      channel: null,
      status: 'filled',
      created_at: '2026-12-01T10:00:00Z',
      created_by_name: null,
      used_at: '2026-12-05T15:30:00Z',
      expires_at: '2026-12-08T10:00:00Z',
    },
  ]

  it('chama patient_intake_history com a clínica da tela e devolve linhas e resumo', async () => {
    db.rpc.mockResolvedValue({ data: rows, error: null })
    const res = await listIntakeHistory(ORG, PATIENT)
    expect(db.rpc).toHaveBeenCalledWith('patient_intake_history', {
      p_org: ORG,
      p_patient_id: PATIENT,
    })
    if (!res.ok) throw new Error('esperava ok')
    expect(res.rows.map((r) => [r.id, r.channel, r.status, r.createdByName])).toEqual([
      ['l2', 'copy', 'open', 'Ana Admin'],
      ['l1', null, 'filled', null],
    ])
    expect(res.rows[0].statusDateText).toBe('15/12/2026')
    expect(res.rows[1].statusDateText).toBe('05/12/2026')
    expect(res.summary).toEqual({ count: 2, key: 'summaryOpen', date: '15/12' })
  })

  it('traz o aceite de cada pedido, com as datas no fuso e idioma da clínica', async () => {
    const none = {
      consent_id: null,
      consent_accepted_at: null,
      consent_text_version: null,
      consent_revoked_at: null,
      consent_revoked_by_name: null,
      consent_revoke_reason: null,
    }
    db.rpc.mockResolvedValue({
      data: [
        {
          ...rows[0],
          consent_id: 'k1',
          consent_accepted_at: '2026-12-05T15:30:00Z',
          consent_text_version: 'provisorio-1',
          consent_revoked_at: '2026-12-09T09:00:00Z',
          consent_revoked_by_name: 'Ana Admin',
          consent_revoke_reason: 'Pediu para retirar',
        },
        {
          ...rows[1],
          consent_id: 'k2',
          consent_accepted_at: '2026-12-05T15:30:00Z',
          consent_text_version: 'provisorio-1',
          consent_revoked_at: null,
          consent_revoked_by_name: null,
          consent_revoke_reason: null,
        },
        { ...rows[1], id: 'l0', ...none },
      ],
      error: null,
    })
    const res = await listIntakeHistory(ORG, PATIENT)
    if (!res.ok) throw new Error('esperava ok')
    const at = (v: string) => formatInstant(v, 'pt-PT', 'Europe/Lisbon', 'dateTime')
    expect(res.rows[0].consent).toEqual({
      id: 'k1',
      acceptedAt: '2026-12-05T15:30:00Z',
      textVersion: 'provisorio-1',
      revokedAt: '2026-12-09T09:00:00Z',
      revokedByName: 'Ana Admin',
      revokeReason: 'Pediu para retirar',
    })
    expect(res.rows[0].consentAcceptedAtText).toBe(at('2026-12-05T15:30:00Z'))
    expect(res.rows[0].consentRevokedAtText).toBe(at('2026-12-09T09:00:00Z'))
    expect(res.rows[1].consent).toMatchObject({ id: 'k2', revokedAt: null, revokedByName: null })
    expect(res.rows[1].consentRevokedAtText).toBeNull()
    expect(res.rows[2].consent).toBeNull()
  })

  it('sem pedidos: lista vazia e sem resumo', async () => {
    db.rpc.mockResolvedValue({ data: [], error: null })
    const res = await listIntakeHistory(ORG, PATIENT)
    expect(res).toMatchObject({ ok: true, rows: [], summary: null })
  })

  it('exige patients.edit', async () => {
    db.permission.mockResolvedValue({ allowed: false, scope: 'team' })
    const res = await listIntakeHistory(ORG, PATIENT)
    expect(db.permission).toHaveBeenCalledWith('patients.edit')
    expect(res).toEqual({ ok: false, error: 'forbidden' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('tela de outra clínica é recusada antes do banco', async () => {
    expect(await listIntakeHistory(OTHER, PATIENT)).toEqual({ ok: false, error: 'clinicChanged' })
    expect(db.audited).not.toHaveBeenCalled()
  })

  it('id que não é uuid: paciente não encontrado, sem chamar o banco', async () => {
    expect(await listIntakeHistory(ORG, 'x')).toEqual({ ok: false, error: 'patientNotFound' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it.each([
    { message: 'patient_not_found', code: undefined, error: 'patientNotFound' },
    { message: 'forbidden', code: '42501', error: 'forbidden' },
    { message: 'boom', code: 'XX000', error: 'generic' },
  ])('erro do banco $message vira $error', async ({ message, code, error }) => {
    db.rpc.mockResolvedValue({ data: null, error: { message, code } })
    expect(await listIntakeHistory(ORG, PATIENT)).toEqual({ ok: false, error })
  })
})
