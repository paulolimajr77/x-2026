// Turno do agente (2.11a): fora do horário, turno mudo, travas de envio e falhas.
import { describe, expect, it } from 'vitest'
import { deveEsperarSaldo } from '@/lib/queue/espera-de-saldo'
import {
  JOB_ID,
  NIGHT,
  ORG,
  NOW,
  agent,
  ago,
  refused,
  say,
  setup,
  type Setup,
} from './helpers/agent-turn'

type Config = NonNullable<Parameters<typeof agent>[1]>['config']
const withConfig = (config: Config) => ({ agents: [agent('ag-1', { config })] })

describe('fora do horário', () => {
  const night = (trigger_config: Record<string, unknown>, now = NIGHT) =>
    setup({ now, context: withConfig({ trigger_config }) })
  const notice = { business_hours_only: true, after_hours: 'notice' as const }

  it('aviso da versão, adiado até a abertura, sem modelo', async () => {
    const turn = night({ ...notice, after_hours_notice: 'Voltamos amanhã.' })
    const result = await turn.run()
    expect(result).toMatchObject({ ok: false, error: null })
    // 20:00 -> 08:00 do dia seguinte.
    const wait = result.ok ? 0 : (result.retryInSeconds ?? 0)
    expect(Math.abs(wait - 12 * 3600)).toBeLessThanOrEqual(60)
    expect(turn.deps.queueReply).toHaveBeenCalledWith(
      JOB_ID,
      'Voltamos amanhã.',
      expect.any(Number),
      expect.any(String),
    )
    expect(turn.deps.callModel).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'deferred' })
  })

  it('sem texto na versão, usa o padrão', async () => {
    const turn = night(notice)
    await turn.run()
    expect(turn.deps.queueReply.mock.calls[0]?.[1]?.trim()).toBeTruthy()
  })

  it('a chave do aviso é a mesma no período e muda no seguinte', async () => {
    const keys: unknown[] = []
    for (const now of [NIGHT, new Date('2026-12-14T23:30:00Z'), new Date('2026-12-15T20:00:00Z')]) {
      const turn = night(notice, now)
      await turn.run()
      keys.push(turn.deps.queueReply.mock.calls[0]?.[3])
    }
    expect(keys[0]).toEqual(expect.any(String))
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })

  it('silent: só adia', async () => {
    const turn = night({ business_hours_only: true, after_hours: 'silent' })
    expect(await turn.run()).toMatchObject({ ok: false, error: null })
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
    expect(turn.deps.callModel).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'deferred' })
  })

  it('sem business_hours_only responde 24 h', async () => {
    const turn = night({ business_hours_only: false })
    expect(await turn.run()).toEqual({ ok: true })
    expect(turn.finished()).toMatchObject({ status: 'replied' })
  })
})

describe('turno mudo', () => {
  const mute = async () => {}

  it('uma correção; ainda mudo, passa a uma pessoa', async () => {
    const turn = setup({ scripts: [mute] })
    expect(await turn.run()).toEqual({ ok: true })
    expect(turn.deps.callModel).toHaveBeenCalledTimes(2)
    expect(turn.deps.requestHandoff).toHaveBeenCalledWith(JOB_ID, 'no_reply')
    expect(turn.finished()).toMatchObject({ status: 'handoff' })
  })

  it('a correção que envia encerra como replied', async () => {
    const turn = setup({ scripts: [mute, say('Abrimos às 8h.')] })
    await turn.run()
    expect(turn.deps.callModel).toHaveBeenCalledTimes(2)
    expect(turn.deps.requestHandoff).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'replied' })
  })
})

describe('travas de envio', () => {
  // O teto conta as respostas no banco no instante do envio (2.13), não as carregadas no começo do turno.
  const replies = (...seconds: number[]) => seconds.map((s) => ({ at: ago(s) }))
  const cap = (agentReplies: ReturnType<typeof replies>): Setup => ({
    context: withConfig({ reply_cap_count: 3, reply_cap_minutes: 10 }),
    gate: { agentReplies },
  })

  it('teto de respostas na janela: não envia, pausa a IA, avisa a equipe e cala o turno', async () => {
    const turn = setup(cap(replies(60, 120, 180)))
    await turn.run()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
    expect(turn.deps.pauseForReplyCap).toHaveBeenCalledWith(JOB_ID, 60)
    expect(turn.deps.noticeVeto).toHaveBeenCalledWith(ORG, {
      kind: 'teto_de_respostas',
      minutes: 60,
    })
    expect(turn.deps.requestHandoff).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'silent', outcomeCode: 'teto_de_respostas' })
  })

  it('respostas fora da janela não contam para o teto', async () => {
    const turn = setup(cap(replies(3600, 3700, 3800)))
    await turn.run()
    expect(turn.deps.queueReply).toHaveBeenCalledTimes(1)
    expect(turn.deps.pauseForReplyCap).not.toHaveBeenCalled()
  })

  it('quase duplicata de um envio recente é recusada ao modelo', async () => {
    const turn = setup({
      context: { agentReplies: [{ text: 'Olá! Como posso ajudar você hoje?', at: ago(60) }] },
      scripts: [say('olá!  como posso ajudar você hoje', 'Abrimos às 8h.')],
    })
    await turn.run()
    expect(turn.results.map(refused)).toEqual([true, false])
    expect(turn.deps.queueReply.mock.calls.map((c) => c[1])).toEqual(['Abrimos às 8h.'])
  })

  it('resposta maior que max_reply_chars é recusada', async () => {
    const turn = setup({
      context: withConfig({ max_reply_chars: 20 }),
      scripts: [say('a'.repeat(21), 'Sim.')],
    })
    await turn.run()
    expect(turn.results.map(refused)).toEqual([true, false])
    expect(turn.deps.queueReply.mock.calls.map((c) => c[1])).toEqual(['Sim.'])
  })

  it('intervalo mínimo desde o último envio: adia sem chamar o modelo', async () => {
    const turn = setup({
      context: {
        ...withConfig({ reply_min_interval_ms: 60_000 }),
        agentReplies: replies(10).map((r) => ({ ...r, text: 'oi' })),
      },
    })
    const result = await turn.run()
    expect(result).toMatchObject({ ok: false, error: null })
    const wait = result.ok ? 0 : (result.retryInSeconds ?? 0)
    expect(wait).toBeGreaterThanOrEqual(49)
    expect(wait).toBeLessThanOrEqual(60)
    expect(turn.deps.callModel).not.toHaveBeenCalled()
  })

  it('a mesma ferramenta falhando 3 vezes é desligada e passa a uma pessoa', async () => {
    const turn = setup({
      scripts: [
        async (use) => {
          for (let i = 0; i < 5; i += 1) await use('clinic_info')
        },
      ],
    })
    turn.deps.clinicInfo.mockRejectedValue(new Error('falhou'))
    await turn.run()
    expect(turn.deps.clinicInfo).toHaveBeenCalledTimes(3)
    expect(turn.deps.requestHandoff).toHaveBeenCalledWith(JOB_ID, 'breaker')
    expect(turn.finished()).toMatchObject({ status: 'handoff' })
  })

  it.each([
    ['human', 'human_took_over'],
    ['superseded', 'superseded'],
  ] as const)('queueReply %s: nada mais sai', async (reason, outcomeCode) => {
    const turn = setup({ scripts: [say('Primeira.', 'Segunda parte bem diferente.')] })
    turn.deps.queueReply.mockResolvedValue({ ok: false, reason })
    expect(await turn.run()).toEqual({ ok: true })
    expect(turn.deps.queueReply).toHaveBeenCalledTimes(1)
    expect(turn.deps.callModel).toHaveBeenCalledTimes(1)
    expect(turn.deps.requestHandoff).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'silent', outcomeCode, sends: [] })
  })
})

describe('falhas', () => {
  const silentModel = async () => {}

  it.each(['budget_exhausted', 'no_allowance'] as const)('%s: passagem budget', async (reason) => {
    const turn = setup({ scripts: [silentModel], result: { ok: false, reason } })
    expect(await turn.run()).toEqual({ ok: true })
    expect(turn.deps.requestHandoff).toHaveBeenCalledWith(JOB_ID, 'budget')
    expect(turn.deps.callModel).toHaveBeenCalledTimes(1)
  })

  it('provedor sem saldo: a fila espera a recarga, sem passagem', async () => {
    const turn = setup({
      scripts: [silentModel],
      result: { ok: false, reason: 'provider_error', code: 'no_credit' },
    })
    const result = await turn.run()
    const error = result.ok ? null : result.error
    expect(deveEsperarSaldo({ createdAt: ago(10) }, error, NOW.getTime())).toBe(true)
    expect(turn.deps.requestHandoff).not.toHaveBeenCalled()
  })

  it.each(['provider_error', 'timeout'] as const)(
    '%s: failed, passagem, sem repetir',
    async (r) => {
      const turn = setup({ scripts: [silentModel], result: { ok: false, reason: r } })
      expect(await turn.run()).toEqual({ ok: true })
      expect(turn.deps.requestHandoff).toHaveBeenCalledWith(JOB_ID, expect.any(String))
      expect(turn.deps.callModel).toHaveBeenCalledTimes(1)
      expect(turn.finished()).toMatchObject({ status: 'failed' })
    },
  )

  it('falha ao ler o contexto lança e nunca responde', async () => {
    const turn = setup()
    turn.deps.turnContext.mockRejectedValue(new Error('worker_db_error'))
    await expect(turn.run()).rejects.toThrow('worker_db_error')
    expect(turn.deps.callModel).not.toHaveBeenCalled()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
  })
})
