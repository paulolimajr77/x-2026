// Turno do agente com a cadeia antes de enviar (2.13, PR A): o que cada veto faz no turno.
import { describe, expect, it } from 'vitest'
import { BEFORE_SEND_CHAIN_VERSION } from '@/lib/agent/guards/before-send'
import { GATE_RAW, JOB_ID, ORG, agent, ago, refused, say, setup } from './helpers/agent-turn'

const repeated = Array.from(
  { length: 6 },
  () => 'Olá, a nossa clínica abre das 8h às 18h todos os dias úteis.',
)

describe('cadeia antes de enviar no turno', () => {
  it('grava o rastro de toda tentativa, com a versão da cadeia e sem o corpo quando passa', async () => {
    const turn = setup()
    await turn.run()
    const [jobId, attempt, version, entries, blocked] =
      turn.deps.recordGateTrace.mock.calls[0] ?? []
    expect([jobId, attempt, version, blocked]).toEqual([JOB_ID, 1, BEFORE_SEND_CHAIN_VERSION, null])
    expect(entries).toHaveLength(18)
    expect(turn.deps.queueReply).toHaveBeenCalledTimes(1)
  })

  it('pediu para sair no meio do turno: o stop relido veta e nada sai', async () => {
    const turn = setup({ gate: { stop: { optedOut: true, reason: 'contato_bloqueado' } } })
    await turn.run()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'silent', outcomeCode: 'contato_bloqueado' })
    // O texto barrado vai ao rastro (linha "a IA não enviou"), nunca a log.
    expect(turn.deps.recordGateTrace.mock.calls[0]?.[4]).toBe('Abrimos às 8h.')
  })

  it('veto irrevogável não gasta a correção do turno mudo', async () => {
    const turn = setup({ gate: { stop: { optedOut: true, reason: 'atendimento_com_humano' } } })
    await turn.run()
    expect(turn.deps.callModel).toHaveBeenCalledTimes(1)
  })

  it('a razão do veto volta ao modelo como erro que ensina', async () => {
    const turn = setup({
      gate: { channelTexts: repeated },
      scripts: [say('Olá, a nossa clínica abre das 8h às 18h todos os dias úteis!')],
    })
    await turn.run()
    expect(refused(turn.results[0])).toBe(true)
    expect(turn.results[0]).toMatchObject({ ok: false, error: { code: 'spinning' } })
  })

  it('o mesmo veto duas vezes no turno passa a conversa a uma pessoa', async () => {
    const turn = setup({
      gate: { channelTexts: repeated },
      scripts: [
        say(
          'Olá, a nossa clínica abre das 8h às 18h todos os dias úteis!',
          'Olá, a nossa clínica abre das 8h às 18h todos os dias úteis.',
        ),
      ],
    })
    await turn.run()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
    expect(turn.deps.requestHandoff).toHaveBeenCalledWith(JOB_ID, 'veto:spinning')
    expect(turn.finished()).toMatchObject({ status: 'handoff', outcomeCode: 'veto_spinning' })
  })

  it('teto já pausado por outra tentativa: veta sem avisar a equipe de novo', async () => {
    const turn = setup({
      context: {
        agents: [agent('ag-1', { config: { reply_cap_count: 3, reply_cap_minutes: 10 } })],
      },
      gate: { agentReplies: [60, 120, 180].map((s) => ({ at: ago(s) })) },
    })
    turn.deps.pauseForReplyCap.mockResolvedValue(false)
    await turn.run()
    expect(turn.deps.noticeVeto).not.toHaveBeenCalled()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
  })

  it('1.ª mensagem ao contato: a apresentação abre o texto que vai para a fila', async () => {
    const turn = setup({ gate: { disclosure: { ...GATE_RAW.disclosure, isFirstOutbound: true } } })
    await turn.run()
    expect(turn.deps.queueReply.mock.calls[0]?.[1]).toBe(
      'Olá! Sou o assistente virtual da clínica.\n\nAbrimos às 8h.',
    )
  })

  it('falha ao ler o contexto do banco: recusa e nunca solta a mensagem', async () => {
    const turn = setup()
    turn.deps.sendGateContext.mockRejectedValue(new Error('worker_db_error'))
    await turn.run()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
    expect(turn.results[0]).toMatchObject({ ok: false, error: { code: 'gate_unavailable' } })
  })

  it('formato inesperado do contexto: recusa (nada é liberado por engano)', async () => {
    const turn = setup()
    turn.deps.sendGateContext.mockResolvedValue({ stop: null } as never)
    await turn.run()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
  })

  it('falha ao gravar o rastro não segura nem solta o texto', async () => {
    const ok = setup()
    ok.deps.recordGateTrace.mockRejectedValue(new Error('worker_db_error'))
    await ok.run()
    expect(ok.deps.queueReply).toHaveBeenCalledTimes(1)

    const vetoed = setup({ gate: { stop: { optedOut: true, reason: 'contato_bloqueado' } } })
    vetoed.deps.recordGateTrace.mockRejectedValue(new Error('worker_db_error'))
    await vetoed.run()
    expect(vetoed.deps.queueReply).not.toHaveBeenCalled()
  })

  it('falha ao pausar ou avisar não solta a mensagem vetada pelo teto', async () => {
    const turn = setup({
      context: {
        agents: [agent('ag-1', { config: { reply_cap_count: 3, reply_cap_minutes: 10 } })],
      },
      gate: { agentReplies: [60, 120, 180].map((s) => ({ at: ago(s) })) },
    })
    turn.deps.pauseForReplyCap.mockRejectedValue(new Error('worker_db_error'))
    await turn.run()
    expect(turn.deps.queueReply).not.toHaveBeenCalled()
    expect(turn.finished()).toMatchObject({ status: 'silent', outcomeCode: 'teto_de_respostas' })
  })

  it('o teto sai do envio: a organização da pausa e do aviso é a da linha do job', async () => {
    const turn = setup({
      context: {
        agents: [agent('ag-1', { config: { reply_cap_count: 3, reply_cap_minutes: 10 } })],
      },
      gate: { agentReplies: [60, 120, 180].map((s) => ({ at: ago(s) })) },
    })
    await turn.run()
    expect(turn.deps.noticeVeto.mock.calls[0]?.[0]).toBe(ORG)
  })

  // Enviar e passar a uma pessoa são do motor, nunca escolha do agente (ferramentas-do-harness do Deskcomm).
  it('send_message e handoff_to_human são montadas sempre, mesmo com a lista de ferramentas vazia', async () => {
    const turn = setup({ context: { agents: [agent('ag-1', { config: { tool_ids: [] } })] } })
    await turn.run()
    expect(Object.keys(turn.request().tools ?? {}).sort()).toEqual([
      'handoff_to_human',
      'send_message',
    ])
  })
})
