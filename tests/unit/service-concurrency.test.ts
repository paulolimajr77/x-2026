// 1.36-f: dois administradores guardando o mesmo serviço. O rascunho leva o updated_at visto ao
// abrir; saveService o manda a save_service (p_expected_updated_at), e o banco recusa com
// 'service_changed' quando alguém gravou no meio: a tela mostra serviceChanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveService } from '@/lib/services/actions'
import { draftFromService, emptyDraft, type ServiceDraft } from '@/lib/services/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const SERVICE = 'c0000000-0000-4000-8000-00000000000c'
const SEEN = '2027-03-01T09:00:00.123456+00:00'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  logError: vi.fn(),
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
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: h.rpc }),
}))
vi.mock('@/lib/observability/log-error', () => ({ logError: h.logError }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const saved = {
  id: SERVICE,
  name: 'Fisioterapia',
  duration_min: 60,
  description: null,
  is_group_class: false,
  sells_single: true,
  sells_package: false,
  sells_plan: false,
  single_price_cents: 6000,
  package_discount_enabled: false,
  plan_sessions_per_week: null,
  vat_mode: 'exempt' as const,
  vat_rate_bp: null,
  vat_exemption_reason: 'Isento de IVA (saúde)',
  status: 'active' as const,
  updated_at: SEEN,
  tiers: [],
  terms: [],
  packs: [],
  professionals: [],
}

const newDraft = (): ServiceDraft => ({
  ...emptyDraft('PT'),
  name: 'Pilates',
  singlePrice: '40',
  vatMode: 'exempt',
  vatReason: 'Isento de IVA (saúde)',
})

beforeEach(() => {
  h.rpc.mockReset()
  h.rpc.mockResolvedValue({ data: null, error: null })
  h.logError.mockReset()
})

describe('rascunho do serviço (1.36-f)', () => {
  it('o rascunho de um serviço gravado leva o updated_at que a tela viu', () => {
    expect(draftFromService(saved).updatedAt).toBe(SEEN)
  })

  it('serviço novo não tem updated_at', () => {
    expect(emptyDraft('PT').updatedAt).toBeNull()
    expect(emptyDraft('BR').updatedAt).toBeNull()
  })
})

describe('saveService confere quem gravou no meio (1.36-f)', () => {
  it('serviço existente manda o updated_at visto', async () => {
    const result = await saveService(ORG, draftFromService(saved))
    expect(result).toEqual({ ok: true, error: null, fieldErrors: {} })
    expect(h.rpc).toHaveBeenCalledWith(
      'save_service',
      expect.objectContaining({ p_org: ORG, p_expected_updated_at: SEEN }),
    )
  })

  it('serviço novo manda nulo (o banco não confere)', async () => {
    await saveService(ORG, newDraft())
    expect(h.rpc).toHaveBeenCalledWith(
      'save_service',
      expect.objectContaining({ p_expected_updated_at: null }),
    )
  })

  it("'service_changed' do banco vira serviceChanged, sem ir ao registro de erros", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { message: 'service_changed', code: '22023' },
    })
    expect(await saveService(ORG, draftFromService(saved))).toEqual({
      ok: false,
      error: 'serviceChanged',
      fieldErrors: {},
    })
    expect(h.logError).not.toHaveBeenCalled()
  })

  it('o texto existe nos dois idiomas (services.errors.serviceChanged)', () => {
    expect((ptBR.services.errors as Record<string, string>).serviceChanged).toBe(
      'Outra pessoa alterou este serviço. Feche e abra de novo para ver a versão atual.',
    )
    expect((ptPT.services.errors as Record<string, string>).serviceChanged).toBe(
      'Outra pessoa alterou este serviço. Feche e abra novamente para ver a versão atual.',
    )
  })
})
