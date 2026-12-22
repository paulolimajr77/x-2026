// 2.13f: a guarda contra menu e robô do Deskcomm (lib/agent-engine/agent/handoff-nao-dispara-com-menu-de-robo.test.ts).
import { describe, expect, it } from 'vitest'

import {
  detectHumanHandoffRequest,
  ehMensagemDeRobo,
  ehRespostaDeRobo,
  pedidoEhOpcaoDoMenu,
} from '@/lib/agent/guards/human-handoff'

const MENU = [
  'Olá! Sou o assistente virtual da Clínica Vida 😊',
  'Escolha uma opção:',
  '1 - Marcar consulta',
  '2 - Valores',
  '3 - Morada',
  '4 - Falar com um atendente',
  'Digite o número da opção desejada.',
].join('\n')

describe('guarda contra o menu do robô', () => {
  it('o padrão vê o pedido no menu, e a guarda o desconta', () => {
    expect(detectHumanHandoffRequest(MENU)).toBe(true)
    expect(pedidoEhOpcaoDoMenu(MENU)).toBe(true)
    expect(ehRespostaDeRobo(MENU)).toBe(true)
  })

  it('menu numa linha só', () => {
    expect(ehRespostaDeRobo('1-Médicos / 2-Terapias / 3-Exames / 4-Falar com um atendente')).toBe(
      true,
    )
  })

  it('quem se declara automação não pede pessoa', () => {
    expect(ehMensagemDeRobo('Sou o assistente virtual da loja, fale com um atendente')).toBe(true)
    expect(ehRespostaDeRobo('Esta é uma mensagem automática de retorno')).toBe(true)
  })

  it('pedido de gente continua sendo pedido', () => {
    for (const frase of [
      'quero falar com uma pessoa',
      'quero a opção 4, falar com um atendente',
      'aqui é o bot de novo? quero falar com uma pessoa',
      '1. o preço\n2. o prazo\nquero falar com um atendente',
    ]) {
      expect(ehRespostaDeRobo(frase), frase).toBe(false)
    }
  })

  it('mensagem vazia nunca é pedido nem robô', () => {
    expect(ehRespostaDeRobo('   ')).toBe(false)
    expect(detectHumanHandoffRequest('   ')).toBe(false)
  })
})
