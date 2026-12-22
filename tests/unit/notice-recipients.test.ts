// 2.4n: quem recebe o aviso (Deskcomm ER-86 e ER-87) com a MESMA pickAgent e checkEligibility do worker.
import { describe, expect, it } from 'vitest'
import type { TurnSnapshot } from '@/lib/agent/eligibility'
import { aiIsLeading, decideNotice, type NoticeFacts } from '@/lib/notifications/recipients'

// Segunda-feira, 10:00 em Lisboa (UTC no inverno).
const NOW = new Date('2026-12-14T10:00:00Z')
const WEEK = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_open: weekday <= 5,
  opens_at: weekday <= 5 ? '08:00:00' : null,
  closes_at: weekday <= 5 ? '18:00:00' : null,
}))
const SNAPSHOT: TurnSnapshot = {
  orgStatus: 'active',
  aiModule: true,
  channelStatus: 'connected',
  onlyHuman: false,
  optedOut: false,
  internal: false,
  aiPausedUntil: null,
  aiPausedIndefinitely: false,
  handoffAt: null,
  assignedUserId: null,
  timezone: 'Europe/Lisbon',
  country: 'PT',
  hours: WEEK,
  holidays: [],
  skipHolidays: false,
}
const AGENT = {
  agentId: 'a1',
  versionId: 'v1',
  priority: 1,
  channelIds: [],
  config: { trigger_config: {} },
}
const facts = (
  over: Partial<NoticeFacts> = {},
  snapshot: Partial<TurnSnapshot> = {},
): NoticeFacts => ({
  me: 'eu',
  snapshot: { ...SNAPSHOT, ...snapshot },
  agents: [],
  channelId: 'canal',
  contact: { candidates: [], originChannelId: null },
  lastAgentId: null,
  meIsAdmin: false,
  meIsChannelResponsible: false,
  channelResponsibles: 0,
  shownName: 'Maria',
  channelName: 'Recepção',
  preview: 'Olá',
  previewKind: null,
  assignedBy: null,
  assignedAt: null,
  now: NOW.toISOString(),
  ...over,
})
const decide = (f: NoticeFacts) => decideNotice(f, NOW)

describe('1. conversa com responsável: só ele e os administradores', () => {
  it('o responsável é avisado', () =>
    expect(decide(facts({}, { assignedUserId: 'eu' }))).toBe(true))
  it('outro colega não', () => expect(decide(facts({}, { assignedUserId: 'colega' }))).toBe(false))
  it('o administrador é avisado mesmo sendo de outro', () =>
    expect(decide(facts({ meIsAdmin: true }, { assignedUserId: 'colega' }))).toBe(true))
  it('responsável do canal NÃO basta quando a conversa tem dono', () =>
    expect(
      decide(
        facts(
          { meIsChannelResponsible: true, channelResponsibles: 1 },
          { assignedUserId: 'colega' },
        ),
      ),
    ).toBe(false))
})

describe('2. sem responsável e a IA conduzindo: ninguém', () => {
  it('agente automático publicado no número, clínica aberta: ninguém é avisado', () => {
    const f = facts({ agents: [AGENT], meIsAdmin: true })
    expect(aiIsLeading(f, NOW)).toBe(true)
    expect(decide(f)).toBe(false)
  })
  it('sem agente publicado, a IA não conduz: avisa', () => {
    expect(aiIsLeading(facts(), NOW)).toBe(false)
    expect(decide(facts())).toBe(true)
  })
  it('agente ligado só a OUTRO número não conta', () => {
    expect(decide(facts({ agents: [{ ...AGENT, channelIds: ['outro'] }] }))).toBe(true)
  })
  it('fora do horário que o agente exige: a IA não conduz, avisa', () => {
    const f = facts({
      agents: [{ ...AGENT, config: { trigger_config: { business_hours_only: true } } }],
    })
    expect(decideNotice(f, NOW)).toBe(false)
    expect(decideNotice(f, new Date('2026-12-14T22:00:00Z'))).toBe(true)
  })
  it('pedido de pessoa (handoff) já conta como IA fora', () => {
    expect(decide(facts({ agents: [AGENT] }, { handoffAt: '2026-12-14T09:59:00Z' }))).toBe(true)
  })
  it('IA pausada ou contato só humano: avisa', () => {
    expect(decide(facts({ agents: [AGENT] }, { aiPausedIndefinitely: true }))).toBe(true)
    expect(decide(facts({ agents: [AGENT] }, { onlyHuman: true }))).toBe(true)
  })
  it('sem os fatos da conversa (falha): avisa', () => {
    expect(decide(facts({ agents: [AGENT], snapshot: null }))).toBe(true)
  })
})

describe('3. sem responsável e a IA fora: os responsáveis do canal', () => {
  it('lista vazia = todos com a permissão', () => expect(decide(facts())).toBe(true))
  it('lista com gente: só quem está nela', () => {
    expect(decide(facts({ channelResponsibles: 2, meIsChannelResponsible: true }))).toBe(true)
    expect(decide(facts({ channelResponsibles: 2, meIsChannelResponsible: false }))).toBe(false)
    expect(decide(facts({ channelResponsibles: 2, meIsAdmin: true }))).toBe(false)
  })
})
