// Proteção de envio e pausa programada (2.2b). O banco é falso: o teste olha quem a ação deixa
// passar e o que ela manda gravar, inclusive a hora da clínica convertida para UTC.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectWhatsApp } from '@/lib/channels/actions'
import {
  cancelChannelPause,
  saveChannelProtection,
  scheduleChannelPause,
} from '@/lib/channels/protection-actions'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'

const spies = vi.hoisted(() => ({ rpc: vi.fn() }))
const org = vi.hoisted(() => ({
  id: 'b0000000-0000-4000-8000-00000000000b',
  name: 'Clínica B',
  country: 'PT',
  currency: 'EUR',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => org }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))

let isAdmin: boolean
let dbError: string | null

beforeEach(() => {
  isAdmin = true
  dbError = null
  org.timezone = 'Europe/Lisbon'
  spies.rpc.mockReset()
  spies.rpc.mockImplementation(async (fn: string) =>
    fn === 'is_clinic_admin'
      ? { data: isAdmin, error: null }
      : { data: ID, error: dbError ? { message: dbError } : null },
  )
})
afterEach(() => {
  vi.useRealTimers()
})

const writes = () => spies.rpc.mock.calls.filter((c) => c[0] !== 'is_clinic_admin')

const save = () => saveChannelProtection(ORG, ID, { dailyCap: 10 })
const schedule = () => scheduleChannelPause(ORG, '2030-06-10T09:00', '2030-06-10T18:00')
const cancel = () => cancelChannelPause(ORG, ID)

describe('só o administrador da clínica', () => {
  it.each([
    ['saveChannelProtection', save],
    ['scheduleChannelPause', schedule],
    ['cancelChannelPause', cancel],
  ])('%s: quem não é administrador recebe forbidden e nada grava', async (_, act) => {
    isAdmin = false
    expect((await act()).error).toBe('forbidden')
    expect(spies.rpc).toHaveBeenCalledWith('is_clinic_admin', { p_org: ORG })
    expect(writes()).toEqual([])
  })
})

describe('gravar a proteção', () => {
  it('manda só as chaves preenchidas, na clínica ativa', async () => {
    expect((await save()).ok).toBe(true)
    expect(writes()).toEqual([
      ['set_channel_protection', { p_org: ORG, p_channel_id: ID, p_protection: { dailyCap: 10 } }],
    ])
  })

  it('voltar ao padrão grava {}', async () => {
    expect((await saveChannelProtection(ORG, ID, {})).ok).toBe(true)
    expect(writes()[0]![1]).toMatchObject({ p_protection: {} })
  })

  it.each([{ dailyCap: 0 }, { replyFrom: 23 }, { chaveNova: 1 }])(
    '%j é recusado antes do banco',
    async (value) => {
      expect((await saveChannelProtection(ORG, ID, value as never)).error).toBe(
        'invalid_protection',
      )
      expect(writes()).toEqual([])
    },
  )
})

describe('agendar pausa: a hora digitada é a da clínica e vai em UTC', () => {
  it.each([
    ['Europe/Lisbon', 'verão', '2030-06-10T09:00', '2030-06-10T08:00:00.000Z'],
    ['Europe/Lisbon', 'inverno', '2030-01-10T09:00', '2030-01-10T09:00:00.000Z'],
    ['America/Sao_Paulo', 'sem verão', '2030-06-10T09:00', '2030-06-10T12:00:00.000Z'],
    ['America/Sao_Paulo', 'verão de 2018', '2018-12-10T09:00', '2018-12-10T11:00:00.000Z'],
  ])('%s (%s): %s vira %s', async (timezone, _, local, utc) => {
    vi.useFakeTimers({ now: new Date('2018-01-01T00:00:00Z'), toFake: ['Date'] })
    org.timezone = timezone
    expect((await scheduleChannelPause(ORG, local, local.replace('T09:00', 'T18:00'))).ok).toBe(
      true,
    )
    const [fn, args] = writes()[0]! as [string, Record<string, string>]
    expect(fn).toBe('schedule_channel_pause')
    expect(args.p_org).toBe(ORG)
    expect(new Date(args.p_starts_at!).toISOString()).toBe(utc)
    expect(Date.parse(args.p_ends_at!) - Date.parse(args.p_starts_at!)).toBe(9 * 3_600_000)
  })

  it('pausa que atravessa o início do horário de verão de Lisboa dura uma hora a menos', async () => {
    await scheduleChannelPause(ORG, '2030-03-30T12:00', '2030-03-31T12:00')
    const args = writes()[0]![1] as Record<string, string>
    expect(new Date(args.p_starts_at!).toISOString()).toBe('2030-03-30T12:00:00.000Z')
    expect(new Date(args.p_ends_at!).toISOString()).toBe('2030-03-31T11:00:00.000Z')
  })

  it.each(['', 'amanhã', '2030-06-10', '2030-02-30T09:00', '2030-06-10T25:00'])(
    'início "%s" é recusado sem chamar o banco',
    async (start) => {
      expect((await scheduleChannelPause(ORG, start, '2030-07-10T18:00')).error).toBe(
        'invalid_pause',
      )
      expect(writes()).toEqual([])
    },
  )
})

describe('recusas do banco chegam à tela com o mesmo código', () => {
  it.each([
    ['invalid_protection', save],
    ['channel_not_found', save],
    ['invalid_pause', schedule],
    ['pause_not_found', cancel],
    ['forbidden', cancel],
  ])('%s', async (message, act) => {
    dbError = message
    expect(await act()).toMatchObject({ ok: false, error: message })
  })

  it('cancelar manda a clínica ativa e a pausa', async () => {
    expect((await cancel()).ok).toBe(true)
    expect(writes()).toEqual([['cancel_channel_pause', { p_org: ORG, p_pause_id: ID }]])
  })
})

describe('ligar um número com o limite atingido', () => {
  it('o erro do banco chega à tela como channel_limit_reached', async () => {
    dbError = 'channel_limit_reached'
    expect(await connectWhatsApp(ORG, { name: 'Recepção', riskAccepted: true })).toMatchObject({
      ok: false,
      error: 'channel_limit_reached',
    })
  })
})
