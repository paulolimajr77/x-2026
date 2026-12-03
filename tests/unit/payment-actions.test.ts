// Forma do país: ligar/desligar não envia name e renomear/repor não envia accepted; o upsert só
// altera as colunas enviadas, então uma coluna a mais apagaria a outra escolha da clínica.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renamePaymentMethod, setPaymentMethodAccepted } from '@/lib/clinic/payment-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'

const db = vi.hoisted(() => ({ upsert: vi.fn() }))

vi.mock('@/lib/tenancy/write-org', () => ({
  getOrgForWrite: async () => ({
    org: { id: 'b0000000-0000-4000-8000-00000000000b', country: 'PT', locale: 'pt-PT' },
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ from: () => ({ upsert: db.upsert }) }),
}))

const sent = () => {
  expect(db.upsert).toHaveBeenCalledTimes(1)
  return db.upsert.mock.calls[0][0]
}
const row = { organization_id: ORG, method_key: 'mbway' }

beforeEach(() => {
  db.upsert.mockReset()
  db.upsert.mockResolvedValue({ error: null })
})

describe('forma de pagamento do país', () => {
  it('desligar não envia name', async () => {
    expect(await setPaymentMethodAccepted(ORG, 'mbway', false)).toEqual({ ok: true })
    expect(sent()).toStrictEqual({ ...row, accepted: false })
  })

  it('renomear não envia accepted', async () => {
    expect(await renamePaymentMethod(ORG, 'mbway', 'Telemóvel')).toEqual({ ok: true })
    expect(sent()).toStrictEqual({ ...row, name: 'Telemóvel' })
  })

  it('repor o nome padrão não envia accepted', async () => {
    expect(await renamePaymentMethod(ORG, 'mbway', null)).toEqual({ ok: true })
    expect(sent()).toStrictEqual({ ...row, name: null })
  })
})
