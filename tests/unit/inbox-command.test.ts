// Quem cuida da conversa (porte de lib/inbox/comando-da-conversa.ts do Deskcomm). A regra mora num
// lugar só; cabeçalho e lista a consomem, e ela concorda com o motor (lib/agent/eligibility.ts).
import { fc, test } from '@fast-check/vitest'
import { describe, expect } from 'vitest'
import { checkEligibility, type TurnSnapshot } from '@/lib/agent/eligibility'
import { conversationCommand, pauseEndLabel, type CommandFacts } from '@/lib/inbox/command'

const NOW = new Date('2026-12-15T12:00:00Z')
const PAST = '2026-12-15T11:00:00+00:00'
const FUTURE = '2026-12-15T12:30:00+00:00'

const facts = (over: Partial<CommandFacts> = {}): CommandFacts => ({
  status: 'open',
  assignee_id: null,
  ai_paused_until: null,
  ai_paused_indefinitely: false,
  handoff_at: null,
  ...over,
})
const of = (over: Partial<CommandFacts> = {}) => conversationCommand(facts(over), NOW)

describe('tabela', () => {
  test('aberta e sem trava: a IA atende e pode ser pausada', () => {
    expect(of()).toEqual({
      who: 'ai',
      aiActive: true,
      pausedUntil: null,
      canResume: false,
      canPauseTimed: true,
      canPauseUntilReturn: true,
      resumeReleases: false,
    })
  })

  test('pausa com prazo vigente, sem responsável: aguarda, mostra até quando', () => {
    expect(of({ ai_paused_until: FUTURE })).toEqual({
      who: 'waiting',
      aiActive: false,
      pausedUntil: FUTURE,
      canResume: true,
      canPauseTimed: false,
      canPauseUntilReturn: true,
      resumeReleases: false,
    })
  })

  test('pausa com prazo vencida volta a IA ativa', () => {
    expect(of({ ai_paused_until: PAST })).toEqual(of())
  })

  test('com responsável: pessoa, sem 30 min/2 h, devolver solta', () => {
    expect(of({ assignee_id: 'u1', ai_paused_indefinitely: true })).toMatchObject({
      who: 'person',
      aiActive: false,
      pausedUntil: null,
      canResume: true,
      canPauseTimed: false,
      canPauseUntilReturn: false,
      resumeReleases: true,
    })
  })

  test('responsável sem pausa gravada já cala (como o motor)', () => {
    expect(of({ assignee_id: 'u1' })).toMatchObject({ who: 'person', aiActive: false })
  })

  test('pediu uma pessoa: aguarda, sem "até quando" mesmo com prazo', () => {
    expect(of({ handoff_at: PAST, ai_paused_until: FUTURE })).toMatchObject({
      who: 'waiting',
      pausedUntil: null,
      canResume: true,
      canPauseTimed: false,
      canPauseUntilReturn: true,
    })
  })

  test('pausa sem prazo e sem responsável: só devolver', () => {
    expect(of({ ai_paused_indefinitely: true })).toMatchObject({
      who: 'waiting',
      canResume: true,
      canPauseUntilReturn: false,
      resumeReleases: false,
    })
  })

  test('encerrada: com responsável continua "person"; sem, "closed"; nunca pausa', () => {
    expect(of({ status: 'closed', assignee_id: 'u1' }).who).toBe('person')
    expect(of({ status: 'closed' })).toMatchObject({
      who: 'closed',
      aiActive: false,
      canResume: false,
      canPauseTimed: false,
      canPauseUntilReturn: false,
    })
  })

  test('encerrada com trava pendurada oferece devolver', () => {
    expect(of({ status: 'closed', ai_paused_indefinitely: true }).canResume).toBe(true)
  })

  test('pausa ilegível conta como calada (falha fechada)', () => {
    expect(of({ ai_paused_until: 'nao-e-data' })).toMatchObject({
      aiActive: false,
      canResume: true,
      canPauseTimed: false,
    })
  })
})

const instant = fc.option(
  fc
    .integer({ min: -100_000, max: 100_000 })
    .map((s) => new Date(NOW.getTime() + s * 1000).toISOString()),
  { nil: null },
)
const anyFacts = fc.record({
  status: fc.constantFrom('open', 'closed'),
  assignee_id: fc.option(fc.uuid(), { nil: null }),
  ai_paused_until: instant,
  ai_paused_indefinitely: fc.boolean(),
  handoff_at: instant,
})

const engine = (f: CommandFacts) => {
  const snapshot: TurnSnapshot = {
    orgStatus: 'active',
    aiModule: true,
    channelStatus: 'connected',
    onlyHuman: false,
    optedOut: false,
    internal: false,
    aiPausedUntil: f.ai_paused_until,
    aiPausedIndefinitely: f.ai_paused_indefinitely,
    handoffAt: f.handoff_at,
    assignedUserId: f.assignee_id,
    timezone: 'Europe/Lisbon',
    country: 'PT',
    hours: [],
    holidays: [],
    skipHolidays: false,
  }
  const result = checkEligibility(snapshot, NOW)
  // Horário de funcionamento é outra pergunta: aqui só interessa a trava.
  return result.eligible || result.reason === 'after_hours'
}

describe('propriedades', () => {
  test.prop([anyFacts])('IA ativa é exatamente o que o motor deixa (conversa aberta)', (f) => {
    const command = conversationCommand(f, NOW)
    expect(command.aiActive).toBe(f.status === 'open' && engine(f))
  })

  test.prop([anyFacts])('pausar com prazo só com a IA ativa; nunca devolver sem trava', (f) => {
    const command = conversationCommand(f, NOW)
    if (command.canPauseTimed) expect(command.aiActive).toBe(true)
    if (command.aiActive) expect(command.canResume).toBe(false)
    if (command.pausedUntil) expect(command.canResume).toBe(true)
  })
})

describe('contato interno', () => {
  test('a IA não atende, não há o que pausar nem devolver', () => {
    expect(of({ is_internal: true })).toEqual({
      who: 'internal',
      aiActive: false,
      pausedUntil: null,
      canResume: false,
      canPauseTimed: false,
      canPauseUntilReturn: false,
      resumeReleases: false,
    })
  })

  test('com responsável, quem manda continua sendo a pessoa; encerrada, "encerrada"', () => {
    expect(of({ is_internal: true, assignee_id: 'u1' }).who).toBe('person')
    expect(of({ is_internal: true, status: 'closed' }).who).toBe('closed')
  })

  test('a IA não fica ativa nunca, qualquer que seja a pausa', () => {
    expect(of({ is_internal: true, ai_paused_until: FUTURE }).aiActive).toBe(false)
    expect(of({ is_internal: false }).aiActive).toBe(true)
  })
})

describe('até quando', () => {
  const label = (until: string, now = NOW) =>
    pauseEndLabel(until, now, 'pt-PT', 'Europe/Lisbon', (time) => `amanhã, ${time}`)

  test('hoje, no fuso da clínica', () => {
    expect(label('2026-12-15T14:30:00Z')).toBe('14:30')
  })

  test('pausa que vira o dia diz "amanhã"', () => {
    expect(label('2026-12-16T00:15:00Z', new Date('2026-12-15T23:30:00Z'))).toBe('amanhã, 00:15')
  })

  test('mais longe mostra a data', () => {
    expect(label('2026-12-18T09:00:00Z')).toBe('18/12, 09:00')
  })
})
