// 1.32-A: o MFA do /admin passa para o servidor (o navegador não lê mais a sessão: cookie
// HttpOnly). startMfa: lista fatores, apaga os não confirmados, cadastra e devolve QR e chave.
// verifyMfa: código de 6 dígitos (zod). As duas exigem administrador da plataforma, sem aal2
// (é a etapa que sobe para aal2).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  status: 'needs_mfa' as 'none' | 'needs_mfa' | 'ok',
  listFactors: vi.fn(),
  unenroll: vi.fn(),
  enroll: vi.fn(),
  challengeAndVerify: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guard', () => ({ platformAdminStatus: async () => h.status }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      mfa: {
        listFactors: h.listFactors,
        unenroll: h.unenroll,
        enroll: h.enroll,
        challengeAndVerify: h.challengeAndVerify,
      },
    },
  }),
}))

import { startMfa, verifyMfa } from '@/lib/admin/mfa-actions'

const FACTOR = 'f0000000-0000-4000-8000-000000000001'

describe('MFA do /admin no servidor', () => {
  beforeEach(() => {
    h.status = 'needs_mfa'
    for (const f of [h.listFactors, h.unenroll, h.enroll, h.challengeAndVerify]) f.mockReset()
    h.unenroll.mockResolvedValue({ error: null })
  })

  it('com fator confirmado: só pede o código', async () => {
    h.listFactors.mockResolvedValue({
      data: { totp: [{ id: FACTOR }], all: [{ id: FACTOR, status: 'verified' }] },
      error: null,
    })
    expect(await startMfa()).toEqual({ kind: 'verify', factorId: FACTOR })
    expect(h.enroll).not.toHaveBeenCalled()
  })

  it('sem fator: apaga os não confirmados e cadastra', async () => {
    h.listFactors.mockResolvedValue({
      data: { totp: [], all: [{ id: 'velho', status: 'unverified' }] },
      error: null,
    })
    h.enroll.mockResolvedValue({
      data: { id: FACTOR, totp: { qr_code: 'data:image/svg+xml;x', secret: 'ABC' } },
      error: null,
    })
    expect(await startMfa()).toEqual({
      kind: 'enroll',
      factorId: FACTOR,
      qr: 'data:image/svg+xml;x',
      secret: 'ABC',
    })
    expect(h.unenroll).toHaveBeenCalledWith({ factorId: 'velho' })
    expect(h.enroll).toHaveBeenCalledWith({ factorType: 'totp' })
  })

  it('erro do servidor de login: falha', async () => {
    h.listFactors.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await startMfa()).toEqual({ kind: 'failed' })
  })

  it('quem não é administrador da plataforma não começa nem confirma', async () => {
    h.status = 'none'
    expect(await startMfa()).toEqual({ kind: 'failed' })
    expect(await verifyMfa(FACTOR, '123456')).toEqual({ ok: false, error: 'forbidden' })
    expect(h.listFactors).not.toHaveBeenCalled()
    expect(h.challengeAndVerify).not.toHaveBeenCalled()
  })

  it('código certo sobe a sessão', async () => {
    h.challengeAndVerify.mockResolvedValue({ data: {}, error: null })
    expect(await verifyMfa(FACTOR, ' 123456 ')).toEqual({ ok: true })
    expect(h.challengeAndVerify).toHaveBeenCalledWith({ factorId: FACTOR, code: '123456' })
  })

  it('código errado no servidor de login', async () => {
    h.challengeAndVerify.mockResolvedValue({ data: null, error: { message: 'invalid' } })
    expect(await verifyMfa(FACTOR, '123456')).toEqual({ ok: false, error: 'invalidCode' })
  })

  it('código fora do formato nem chega ao servidor de login', async () => {
    for (const code of ['12345', '1234567', 'abcdef', '', '12 456']) {
      expect(await verifyMfa(FACTOR, code)).toEqual({ ok: false, error: 'invalidCode' })
    }
    expect(await verifyMfa('nao-e-uuid', '123456')).toEqual({ ok: false, error: 'invalidCode' })
    expect(h.challengeAndVerify).not.toHaveBeenCalled()
  })
})
