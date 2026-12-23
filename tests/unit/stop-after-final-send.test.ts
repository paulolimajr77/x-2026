// 2.13f P4: o laço só para num envio aceito, marcado como final e sem ação anunciada pendente
// (casos do Deskcomm, lib/agent-engine/agent/parada-apos-envio.test.ts).
import { describe, expect, it } from 'vitest'

import { stopAfterFinalSend } from '@/lib/agent/turn/stop-after-final-send'
import type { TurnState } from '@/lib/agent/turn/tools'
import { say, setup, type Script } from './helpers/agent-turn'

type Call = { name: string; ok?: boolean; text?: string; final?: boolean }

/** Simula os passos do modelo: cada passo grava chamadas no estado e pergunta se para. */
function stopsAt(...steps: Call[][]): boolean[] {
  const state = { toolCalls: [], outbound: [], handoff: false } as unknown as TurnState
  const stop = stopAfterFinalSend(state)
  return steps.map((step) => {
    for (const c of step) {
      const ok = c.ok ?? true
      state.toolCalls.push({ name: c.name, ok })
      if (c.name === 'send_message' && ok)
        state.outbound.push({ text: c.text ?? '', final: c.final === true })
      if (c.name === 'handoff_to_human' && ok) state.handoff = true
    }
    return stop()
  })
}
const send = (text: string, over: Partial<Call> = {}): Call => ({
  name: 'send_message',
  text,
  final: true,
  ...over,
})
const NEUTRO = 'Funcionamos de segunda a sexta, das 9h às 18h.'
const PESSOA = 'Vou pedir à equipa que confirme.'

describe('stopAfterFinalSend', () => {
  it('envio aceito, final e neutro para', () => expect(stopsAt([send(NEUTRO)])).toEqual([true]))

  it('dois envios no passo, um marcado, para', () =>
    expect(stopsAt([send('Olá!', { final: false }), send(NEUTRO)])).toEqual([true]))

  it.each([
    ['sem a marca', [send(NEUTRO, { final: false })]],
    ['envio recusado', [send(NEUTRO, { ok: false })]],
    ['um aceito e um recusado', [send(NEUTRO), send('Outra', { ok: false })]],
    ['passo com outra ferramenta', [send(NEUTRO), { name: 'clinic_info' }]],
    ['passo sem chamadas', []],
    ['promessa de pessoa', [send(PESSOA)]],
    ['agenda por verificar', [send('Vou verificar os horários e já lhe digo.')]],
    ['retorno prometido', [send('Combinado, ligo-lhe amanhã.')]],
  ] as [string, Call[]][])('%s não para', (_nome, step) => expect(stopsAt(step)).toEqual([false]))

  it('a promessa num passo anterior sem marca ainda segura o final neutro', () =>
    expect(stopsAt([send(PESSOA, { final: false })], [send(NEUTRO)])).toEqual([false, false]))

  it('promessa cumprida pela passagem libera', () =>
    expect(stopsAt([{ name: 'handoff_to_human' }], [send(PESSOA)])).toEqual([false, true]))

  it('a marca de um passo anterior não vale para o passo seguinte', () =>
    expect(stopsAt([send(PESSOA)], [send(NEUTRO, { final: false })])).toEqual([false, false]))
})

describe('turno: parada depois do envio final', () => {
  const final =
    (text: string): Script =>
    async (use, request) => {
      await use('send_message', { text, final: true })
      expect(request.stopWhen?.()).toBe(true)
    }

  it('resposta comum com final: uma chamada ao modelo e fecha como respondida', async () => {
    const t = setup({ scripts: [final('Abrimos às 8h.')] })
    await t.run()
    expect(t.deps.callModel).toHaveBeenCalledTimes(1)
    expect(t.finished()).toMatchObject({ status: 'replied' })
  })

  it('sem a marca o laço continua aberto', async () => {
    const t = setup({
      scripts: [
        async (use, request) => {
          await say('Abrimos às 8h.')(use, request)
          expect(request.stopWhen?.()).toBe(false)
        },
      ],
    })
    await t.run()
    expect(t.finished()).toMatchObject({ status: 'replied' })
  })

  it('promessa de pessoa sem ferramenta: o laço segue aberto e o fim do turno passa', async () => {
    const t = setup({
      scripts: [
        async (use, request) => {
          await use('send_message', { text: PESSOA, final: true })
          expect(request.stopWhen?.()).toBe(false)
        },
      ],
    })
    await t.run()
    expect(t.deps.requestHandoff).toHaveBeenCalledWith(7, 'promised_handoff')
    expect(t.finished()).toMatchObject({ status: 'handoff', outcomeCode: 'promised_handoff' })
  })

  it('modelo cai depois de um envio aceito: fecha sem repetir a mensagem', async () => {
    const t = setup({
      scripts: [say('Abrimos às 8h.')],
      result: { ok: false, code: 'provider_error', reason: 'provider_down' } as never,
    })
    await t.run()
    expect(t.deps.queueReply).toHaveBeenCalledTimes(1)
    expect(t.deps.callModel).toHaveBeenCalledTimes(1)
    expect(t.finished()).toMatchObject({ status: 'replied' })
  })

  it('o texto da resposta não vai para o traço', async () => {
    const t = setup({ scripts: [final('Abrimos às 8h.')] })
    await t.run()
    expect(JSON.stringify(t.finished())).not.toContain('Abrimos')
  })
})

describe('stopAfterFinalSend: achados da revisão', () => {
  it('na volta de correção o cursor começa no que o turno já fez', () => {
    const state = {
      toolCalls: [{ name: 'send_message', ok: false }],
      outbound: [],
      handoff: false,
    } as unknown as TurnState
    const stop = stopAfterFinalSend(state)
    state.toolCalls.push({ name: 'send_message', ok: true })
    state.outbound.push({ text: NEUTRO, final: true })
    expect(stop(1)).toBe(true)
  })

  it('chamada do passo que não chegou a executar (argumento inválido) não para', () => {
    const state = { toolCalls: [], outbound: [], handoff: false } as unknown as TurnState
    const stop = stopAfterFinalSend(state)
    state.toolCalls.push({ name: 'send_message', ok: true })
    state.outbound.push({ text: NEUTRO, final: true })
    expect(stop(2)).toBe(false)
  })
})
