// 2.13f P3: o pedido do paciente é lido antes do modelo (passa sem gastar modelo).
import { describe, expect, it } from 'vitest'

import { patientAsksPerson } from '@/lib/agent/turn/patient-asks-person'
import type { TurnContext } from '@/lib/agent/turn/contract'
import { agent, ago, CONTEXT, GATE_RAW, NIGHT, say, setup } from './helpers/agent-turn'

const msg = (from: TurnContext['messages'][number]['from'], text: string, s = 10) => ({
  from,
  text,
  at: ago(s),
})
const PEDIDO = [msg('patient', 'Quero falar com uma pessoa')]
const AVISO_PT =
  'Claro. Vou passar a conversa a uma pessoa da equipa, que lhe responde por aqui assim que possível.'

describe('patientAsksPerson', () => {
  it('pedido na última mensagem', () => expect(patientAsksPerson(PEDIDO)).toBe(true))

  it('pedido no meio de uma rajada de 5 mensagens não se perde', () => {
    const rajada = ['oi', 'olha', 'quero falar com uma pessoa', 'é urgente', '?'].map((t) =>
      msg('patient', t),
    )
    expect(patientAsksPerson(rajada)).toBe(true)
  })

  it('pedido já respondido não passa de novo', () => {
    for (const quem of ['agent', 'team'] as const) {
      expect(patientAsksPerson([...PEDIDO, msg(quem, 'Sim.'), msg('patient', 'obrigado')])).toBe(
        false,
      )
    }
  })

  it('mensagem automática entre o pedido e o turno não apaga o pedido', () => {
    expect(patientAsksPerson([...PEDIDO, msg('automation', 'Lembrete da consulta.')])).toBe(true)
  })

  it.each([
    [''],
    ['🙂'],
    ['4 - Falar com um atendente\n5 - Sair\nDigite o número da opção'],
    ['Sou o assistente virtual, para falar com uma pessoa responda'],
    ['não quero falar com uma pessoa'],
    ['a'.repeat(10_000)],
  ])('%j não passa', (texto) => expect(patientAsksPerson([msg('patient', texto)])).toBe(false))
})

describe('turno: o paciente pede uma pessoa', () => {
  it('um aviso só, a conversa passa e o modelo não é chamado', async () => {
    const t = setup({ context: { messages: PEDIDO } })
    await expect(t.run()).resolves.toEqual({ ok: true })
    expect(t.deps.callModel).not.toHaveBeenCalled()
    expect(t.deps.queueReply).toHaveBeenCalledTimes(1)
    expect(t.deps.queueReply.mock.calls[0]?.[1]).toBe(AVISO_PT)
    expect(t.deps.requestHandoff).toHaveBeenCalledTimes(1)
    expect(t.deps.requestHandoff).toHaveBeenCalledWith(7, 'patient_request')
    expect(t.finished()).toMatchObject({
      status: 'handoff',
      outcomeCode: 'patient_request',
      costMicros: null,
      steps: 0,
    })
    // O aviso sai antes de calar.
    expect(t.deps.queueReply.mock.invocationCallOrder[0]!).toBeLessThan(
      t.deps.requestHandoff.mock.invocationCallOrder[0]!,
    )
  })

  it('clínica pt-BR recebe o aviso em pt-BR', async () => {
    const t = setup({
      context: { messages: PEDIDO, clinic: { ...CONTEXT.clinic, locale: 'pt-BR' } },
    })
    await t.run()
    expect(t.deps.queueReply.mock.calls[0]?.[1]).toContain('uma pessoa da equipe')
  })

  it('pessoa vence o assunto comercial do agente sem preços e o intervalo entre respostas', async () => {
    const t = setup({
      context: {
        messages: [msg('patient', 'qual o valor? quero falar com uma pessoa')],
        agents: [agent('ag-1', { config: { reply_rest_ms: 600_000 } })],
        agentReplies: [{ text: 'Olá', at: ago(1) }],
      },
    })
    await t.run()
    expect(t.deps.requestHandoff).toHaveBeenCalledWith(7, 'patient_request')
    expect(t.deps.queueReply).toHaveBeenCalledTimes(1)
  })

  it('fora do horário também passa e não recebe o aviso de fora do horário', async () => {
    const t = setup({
      now: NIGHT,
      context: {
        messages: PEDIDO,
        agents: [agent('ag-1', { config: { trigger_config: { business_hours_only: true } } })],
      },
    })
    await t.run()
    expect(t.deps.queueReply.mock.calls.map((c) => c[1])).toEqual([AVISO_PT])
    expect(t.deps.requestHandoff).toHaveBeenCalledWith(7, 'patient_request')
  })

  it('o mesmo aviso para muitos pacientes do número não é vetado como repetição', async () => {
    const t = setup({
      context: { messages: PEDIDO },
      gate: { channelTexts: [AVISO_PT, AVISO_PT, AVISO_PT, AVISO_PT] },
    })
    await t.run()
    expect(t.deps.queueReply).toHaveBeenCalledTimes(1)
  })

  it('pedir de novo minutos depois ainda recebe o aviso', async () => {
    const t = setup({
      context: { messages: PEDIDO, agentReplies: [{ text: AVISO_PT, at: ago(5) }] },
    })
    await t.run()
    expect(t.deps.queueReply).toHaveBeenCalledTimes(1)
  })

  it('aviso vetado pelo teto ou falha no envio não impede a passagem', async () => {
    const falha = setup({ context: { messages: PEDIDO } })
    falha.deps.queueReply.mockRejectedValue(new Error('fora do ar'))
    await falha.run()
    expect(falha.deps.requestHandoff).toHaveBeenCalledWith(7, 'patient_request')

    const vetado = setup({
      context: { messages: PEDIDO },
      gate: { ...GATE_RAW, stop: { optedOut: true, reason: 'contato_bloqueado' } },
    })
    await vetado.run()
    expect(vetado.deps.queueReply).not.toHaveBeenCalled()
    expect(vetado.deps.requestHandoff).toHaveBeenCalledWith(7, 'patient_request')
  })

  it('alguém assumiu enquanto o turno rodava: cala, sem passar', async () => {
    const t = setup({ context: { messages: PEDIDO } })
    t.deps.queueReply.mockResolvedValue({ ok: false, reason: 'human' })
    await t.run()
    expect(t.deps.requestHandoff).not.toHaveBeenCalled()
    expect(t.finished()).toMatchObject({ status: 'silent', outcomeCode: 'human_took_over' })
  })

  it('paciente escreveu de novo: o turno novo trata, este cala', async () => {
    const t = setup({ context: { messages: PEDIDO } })
    t.deps.queueReply.mockResolvedValue({ ok: false, reason: 'superseded' })
    await t.run()
    expect(t.deps.requestHandoff).not.toHaveBeenCalled()
    expect(t.finished()).toMatchObject({ status: 'silent', outcomeCode: 'superseded' })
  })

  it('falha ao passar a conversa lança; a repetição do job passa sem novo aviso', async () => {
    const t = setup({ context: { messages: PEDIDO } })
    t.deps.requestHandoff.mockRejectedValueOnce(new Error('banco'))
    await expect(t.run()).rejects.toThrow('banco')

    const depois = setup({
      context: { answered: true, agentReplies: [{ text: AVISO_PT, at: ago(5) }] },
    })
    await depois.handler.run({
      id: 7,
      organizationId: 'org-a',
      payload: {
        conversationId: CONTEXT.conversationId,
        triggerMessageId: 'a0000000-0000-4000-8000-000000000002',
      },
      attempts: 2,
      createdAt: ago(60),
    })
    expect(depois.deps.queueReply).not.toHaveBeenCalled()
    expect(depois.deps.requestHandoff).toHaveBeenCalledWith(7, 'promised_handoff')
  })

  it('na primeira entrega, resposta já dada continua calando', async () => {
    const t = setup({ context: { answered: true, agentReplies: [{ text: AVISO_PT, at: ago(5) }] } })
    await t.run()
    expect(t.deps.requestHandoff).not.toHaveBeenCalled()
    expect(t.finished()).toMatchObject({ status: 'silent', outcomeCode: 'answered' })
  })

  it('sem pedido, o turno segue para o modelo', async () => {
    const t = setup({ scripts: [say('Abrimos às 8h.')] })
    await t.run()
    expect(t.deps.callModel).toHaveBeenCalled()
    expect(t.deps.requestHandoff).not.toHaveBeenCalled()
  })
})

// Achado do E2E: a apresentação obrigatória ("se precisar, chamo…") não é promessa do assistente.
describe.each([
  'Olá! Sou o assistente virtual da clínica. Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.',
  'Olá! Sou o assistente virtual da clínica. Vou ajudar você por aqui e, se precisar, chamo uma pessoa da equipe.',
  'Sou o assistente virtual. Chamo uma pessoa da equipa quando quiser.',
])('turno: primeira resposta com a apresentação "%s"', (apresentacao) => {
  it('responde e a conversa continua com a IA', async () => {
    const t = setup({
      scripts: [say('Rua das Flores 12.')],
      gate: { disclosure: { text: apresentacao, isFirstOutbound: true } },
    })
    await t.run()
    expect(t.deps.queueReply.mock.calls[0]?.[1]).toContain(apresentacao)
    expect(t.deps.requestHandoff).not.toHaveBeenCalled()
    expect(t.finished()).toMatchObject({ status: 'replied' })
  })
})

describe('oferta condicional de pessoa', () => {
  it('a repetição do job não passa a conversa por causa da apresentação de fábrica', async () => {
    const t = setup({
      context: {
        answered: true,
        agentReplies: [
          {
            text: 'Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.\n\nRua das Flores 12.',
            at: ago(1),
          },
        ],
      },
    })
    await t.handler.run({
      id: 7,
      organizationId: 'org-a',
      payload: {
        conversationId: CONTEXT.conversationId,
        triggerMessageId: 'a0000000-0000-4000-8000-000000000002',
      },
      attempts: 2,
      createdAt: ago(60),
    })
    expect(t.deps.requestHandoff).not.toHaveBeenCalled()
  })
})
