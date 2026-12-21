// Cadeia antes de enviar (2.13, PR A): cada trava, a ordem do veto, o rastro e a falha fechada.
import { describe, expect, it } from 'vitest'
import {
  BEFORE_SEND_GATES,
  evaluateBeforeSend,
  VETOS_IRREVOGAVEIS,
  type Gate,
  type GateContext,
} from '@/lib/agent/guards/before-send'
import {
  buildGateContext,
  sendGateRawSchema,
  type SendGateRaw,
} from '@/lib/agent/guards/gate-context'

const NOW = new Date('2026-12-14T10:00:00Z')
const iso = (secondsAgo: number) => new Date(NOW.getTime() - secondsAgo * 1000).toISOString()

const RAW: SendGateRaw = {
  stop: { optedOut: false, reason: null },
  protection: {},
  lastInboundAt: iso(30),
  agentReplies: [],
  recentMessages: [{ from: 'patient', text: 'Qual é o horário?', at: iso(30) }],
  channelTexts: [],
  disclosure: { text: 'Olá! Sou o assistente virtual da clínica.', isFirstOutbound: false },
  timezone: 'Europe/Lisbon',
  currency: 'EUR',
  promise: null,
  catalogCents: [],
  history: [],
  contactName: null,
}
const CONFIG = { replyCapCount: 3, replyCapMinutes: 10 }
const TURN = { toolCalls: [], citedTexts: [], commercialRestricted: false }
const ctx = (raw: Partial<SendGateRaw> = {}, body = 'Abrimos às 8h.'): GateContext =>
  buildGateContext({ ...RAW, ...raw }, { now: NOW, body, config: CONFIG, turn: TURN })
const run = (raw: Partial<SendGateRaw> = {}, body?: string) => evaluateBeforeSend(ctx(raw, body))
const vetoed = (r: ReturnType<typeof run>) => (r.status === 'vetoed' ? r : null)

describe('cadeia antes de enviar', () => {
  it('conversa normal: passa e o rastro mostra as 18 travas na ordem', () => {
    const r = run()
    expect(r.status).toBe('ok')
    expect(r.trace.map((t) => t.gate)).toEqual(BEFORE_SEND_GATES.map((g) => g.name))
    // As que não se aplicam aparecem como "skipped" com o motivo, nunca como "pass" mudo.
    expect(
      r.trace.filter((t) => t.verdict === 'skipped').map((t) => `${t.gate}:${t.code}`),
    ).toEqual(['lgpd:not_applicable', 'pacing:not_applicable', 'messaging_window:not_applicable'])
  })

  it.each([
    ['contato_bloqueado', 'contato_bloqueado'],
    ['contato_interno', 'contato_interno'],
    ['atendimento_com_humano', 'atendimento_com_humano'],
  ] as const)('stop (%s) veta primeiro e é irrevogável', (reason, code) => {
    const r = vetoed(run({ stop: { optedOut: true, reason } }))
    expect(r).toMatchObject({ gate: 'stop', code })
    expect(VETOS_IRREVOGAVEIS.has(code)).toBe(true)
  })

  it('o 1.º veto decide e as travas seguintes ficam "skipped" no rastro', () => {
    const r = vetoed(run({ stop: { optedOut: true, reason: 'contato_bloqueado' } }))
    expect(r?.trace[0]).toEqual({ gate: 'stop', verdict: 'veto', code: 'contato_bloqueado' })
    expect(r?.trace.slice(1).every((t) => t.verdict === 'skipped' && t.code === undefined)).toBe(
      true,
    )
    expect(r?.trace).toHaveLength(BEFORE_SEND_GATES.length)
  })

  it('teto de respostas: conta no banco dentro da janela e veta no limite', () => {
    const replies = [60, 120, 180].map((s) => ({ at: iso(s) }))
    const r = vetoed(run({ agentReplies: replies }))
    expect(r).toMatchObject({ gate: 'teto_de_respostas', code: 'teto_de_respostas' })
    expect(r?.detail).toMatchObject({ na_janela: 3, teto: 3, janela_minutos: 10 })
    expect(VETOS_IRREVOGAVEIS.has('teto_de_respostas')).toBe(true)
  })

  it('respostas fora da janela não contam', () => {
    const replies = [3600, 3700, 3800].map((s) => ({ at: iso(s) }))
    expect(run({ agentReplies: replies }).status).toBe('ok')
  })

  it('robô do outro lado: menu numerado repetido vira veto irrevogável', () => {
    const menu = 'Olá! Digite:\n1 - Vendas\n2 - Suporte\n3 - Financeiro\n4 - Falar com atendente'
    const recentMessages: SendGateRaw['recentMessages'] = [0, 1, 2, 3].flatMap((i) => [
      { from: 'patient' as const, text: menu, at: iso(500 - i * 100) },
      { from: 'agent' as const, text: `Pode dizer o que precisa? ${i}`, at: iso(450 - i * 100) },
    ])
    const r = vetoed(run({ recentMessages }))
    expect(r).toMatchObject({ gate: 'interlocutor_automatico', code: 'interlocutor_automatico' })
  })

  it('o menu da própria clínica enviado uma vez não é robô (negativo)', () => {
    const menu = 'Posso ajudar com:\n1 - Marcar consulta\n2 - Preços\n3 - Endereço'
    const recentMessages: SendGateRaw['recentMessages'] = [
      { from: 'patient', text: 'Oi', at: iso(100) },
      { from: 'agent', text: menu, at: iso(90) },
      { from: 'patient', text: '2', at: iso(60) },
    ]
    expect(run({ recentMessages }).status).toBe('ok')
  })

  it('repetição: texto quase igual ao que o número já enviou é vetado (revogável)', () => {
    const channelTexts = Array.from(
      { length: 6 },
      () => 'Olá, a nossa clínica abre das 8h às 18h todos os dias úteis.',
    )
    const r = vetoed(
      run({ channelTexts }, 'Olá, a nossa clínica abre das 8h às 18h todos os dias úteis!'),
    )
    expect(r).toMatchObject({ gate: 'spinning', code: 'spinning' })
    expect(VETOS_IRREVOGAVEIS.has('spinning')).toBe(false)
  })

  it('1.ª mensagem ao contato: a apresentação é acrescentada no início, uma vez', () => {
    const r = run({ disclosure: { ...RAW.disclosure, isFirstOutbound: true } })
    expect(r).toMatchObject({
      status: 'ok',
      body: 'Olá! Sou o assistente virtual da clínica.\n\nAbrimos às 8h.',
    })
  })

  it('já se apresentou no próprio texto: não duplica', () => {
    const body = 'Olá! Sou o assistente virtual da clínica. Abrimos às 8h.'
    const r = run({ disclosure: { ...RAW.disclosure, isFirstOutbound: true } }, body)
    expect(r).toMatchObject({ status: 'ok', body })
  })

  it('contato que já recebeu mensagem: sem apresentação', () => {
    expect(run({ disclosure: { ...RAW.disclosure, isFirstOutbound: false } })).toMatchObject({
      body: 'Abrimos às 8h.',
    })
  })

  it('trava que lança vira veto gate_error: falha fechada, nunca solta a mensagem', () => {
    const quebrada: Gate = {
      name: 'quebrada',
      evaluate: () => {
        throw new Error('boom')
      },
    }
    const r = vetoed(evaluateBeforeSend(ctx(), [...BEFORE_SEND_GATES.slice(0, 2), quebrada]))
    expect(r).toMatchObject({ gate: 'quebrada', code: 'gate_error' })
  })

  it('o rastro nunca leva o corpo da mensagem', () => {
    const r = run({}, 'Segredo clínico: diagnóstico X')
    expect(JSON.stringify(r.trace)).not.toContain('Segredo')
  })
})

describe('contexto de envio', () => {
  it('formato errado do banco lança (o envio é recusado, nunca liberado)', () => {
    expect(() => sendGateRawSchema.parse({ ...RAW, stop: undefined })).toThrow()
    expect(() => sendGateRawSchema.parse({ ...RAW, disclosure: { text: 1 } })).toThrow()
  })
})
