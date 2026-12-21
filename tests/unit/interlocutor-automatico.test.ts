/**
 * INTERLOCUTOR AUTOMÁTICO (#4590, item 2), parte pura (porte do Deskcomm).
 *
 * O que este arquivo prova, sem banco nem cadeia:
 *  1. o incidente (menu repetido + IA no mesmo molde) é barrado pela régua;
 *  2. um menu sozinho, uma loja e um pedido em lista não calam cliente humano;
 *  3. rajada humana (#1044) e cliente engajado (#4714) não viram veto;
 *  4. repetição exige TRÊS cópias, e as três cópias somam uma família só;
 *  5. o menu da própria clínica enviado uma vez não conta como robô;
 *  6. o gate tem os estados ausente, leitura falhou, abaixo e acima do limiar.
 *
 * Fora daqui (PR B): a leitura da amostra em `messages`, o aviso na Central, o silêncio da
 * conversa e a volta ao automático (que depende de `conversations.metadata`).
 */
import { describe, expect, it } from 'vitest'

import {
  CODIGO_DO_INTERLOCUTOR_AUTOMATICO,
  avaliarInterlocutor,
  ehMenuNumerado,
  interlocutorAutomaticoGate,
  interlocutorEhAutomatico,
  type MensagemDaAmostra,
  type QuadroDoInterlocutor,
} from '@/lib/agent/guards/interlocutor-automatico'

const COMECO = new Date('2026-11-10T13:00:00Z') // 10h BRT, terça
const em = (segundos: number) => new Date(COMECO.getTime() + segundos * 1000)

const MENU = '1 - Consultar saldo\n2 - Fazer pagamento\n3 - Falar com atendente'
const PEDIDO_EM_TRES = '1 - camiseta preta P\n2 - camiseta preta M\n3 - bermuda jeans 42'
const ABERTURA = 'Olá! Aqui é a Lia, assistente virtual da Clínica Sorriso. '

function recebida(body: string, sentAt: Date): MensagemDaAmostra {
  return { direction: 'inbound', body, sentAt, sentVia: null }
}

function respostaDaIa(body: string, sentAt: Date): MensagemDaAmostra {
  return { direction: 'outbound', body, sentAt, sentVia: 'ai' }
}

/** O veredito do gate com o quadro dado; o quadro ausente é o caso "não armado". */
function avalia(quadro?: QuadroDoInterlocutor) {
  return interlocutorAutomaticoGate.evaluate(
    quadro === undefined ? {} : { interlocutorAutomatico: quadro },
  )
}

describe('o incidente é barrado pela régua', () => {
  const incidente: MensagemDaAmostra[] = [
    recebida(MENU, em(-60)),
    recebida(MENU, em(-52)),
    recebida(MENU, em(-45)),
    respostaDaIa('Olá! Sou o assistente virtual e posso ajudar com o seu saldo agora', em(-40)),
    respostaDaIa('Olá! Sou o assistente virtual e posso ajudar com o seu pedido hoje', em(-30)),
    respostaDaIa('Olá! Sou o assistente virtual e posso ajudar com a sua conta aqui', em(-20)),
  ]

  it('menu repetido e molde da IA somam pistas e duas famílias do outro lado', () => {
    const quadro = avaliarInterlocutor(incidente)
    expect(quadro.pistas).toBe(4)
    // O molde da IA entra na lista, mas não fecha a conta: o que fecha são menu e repetição.
    expect(quadro.familias).toEqual(['repeticao', 'menu', 'molde_da_ia'])
    expect(interlocutorEhAutomatico(quadro)).toBe(true)
  })

  it('o gate veta com o código, o motivo e o detalhe medidos', () => {
    const r = avalia({ ...avaliarInterlocutor(incidente), naoConferido: false, recebidas: 3 })
    if (r.pass) throw new Error('esperava veto e o gate passou')
    expect(r.code).toBe(CODIGO_DO_INTERLOCUTOR_AUTOMATICO)
    expect(r.reason).toMatch(/ATENDIMENTO AUTOMÁTICO/)
    expect(r.reason).toMatch(/Encerre o turno/)
    expect(r.detail).toEqual({ pistas: 4, familias: 'repeticao,menu,molde_da_ia', recebidas: 3 })
  })
})

describe('a régua do disparo exige 3 pistas E 2 famílias estruturais', () => {
  it('três pistas e duas famílias disparam', () => {
    expect(interlocutorEhAutomatico({ pistas: 3, familias: ['menu', 'repeticao'] })).toBe(true)
  })

  it('duas pistas não disparam', () => {
    expect(interlocutorEhAutomatico({ pistas: 2, familias: ['menu', 'repeticao'] })).toBe(false)
  })

  it('uma família só não dispara, mesmo com muitas pistas', () => {
    expect(interlocutorEhAutomatico({ pistas: 5, familias: ['menu'] })).toBe(false)
  })

  it('molde da IA e cadência não completam a segunda família', () => {
    expect(interlocutorEhAutomatico({ pistas: 4, familias: ['repeticao', 'molde_da_ia'] })).toBe(
      false,
    )
    expect(interlocutorEhAutomatico({ pistas: 4, familias: ['menu', 'molde_da_ia'] })).toBe(false)
    expect(interlocutorEhAutomatico({ pistas: 4, familias: ['repeticao', 'cadencia'] })).toBe(false)
  })
})

describe('um menu sozinho não pode calar uma loja', () => {
  it('menu numerado UMA vez com conversa humana depois não dispara', () => {
    const quadro = avaliarInterlocutor([
      recebida(MENU, em(-300)),
      recebida(
        'oi, apertei 1 sem querer, queria falar com uma pessoa sobre a minha compra',
        em(-240),
      ),
      recebida('o pedido chegou com a caixa amassada, consegue me ajudar?', em(-120)),
      respostaDaIa('Claro! Pode me passar o número do pedido?', em(-100)),
      recebida('é o pedido 88231, comprei na semana passada', em(-80)),
    ])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })

  it('o menu da própria clínica enviado uma vez, com a resposta do cliente, não conta', () => {
    // Caso negativo: a clínica mandou o próprio menu (saída da IA, não entrada) e o
    // paciente respondeu uma vez. Nada de repetição, nem de menu do outro lado.
    const quadro = avaliarInterlocutor([respostaDaIa(MENU, em(0)), recebida('1', em(20))])
    expect(quadro.familias).toEqual([])
    expect(quadro.pistas).toBe(0)
  })

  it('a MESMA mensagem só duas vezes é reenvio, não robô: repetição exige três', () => {
    const quadro = avaliarInterlocutor([
      recebida('segue o comprovante do pix que eu acabei de mandar', em(-600)),
      recebida('segue o comprovante do pix que eu acabei de mandar', em(-540)),
    ])
    expect(quadro.pistas).toBe(0)
    expect(quadro.familias).toEqual([])
  })

  it('o detector de menu exige a lista numerada inteira ou a instrução explícita', () => {
    expect(ehMenuNumerado('1 - vendas')).toBe(false)
    expect(ehMenuNumerado(MENU)).toBe(true)
    expect(ehMenuNumerado('Digite 1 para falar com o atendimento')).toBe(true)
  })
})

describe('cliente humano em rajada (#1044)', () => {
  it('"oi", "bom dia" e um pedido em segundos não viram veto', () => {
    const quadro = avaliarInterlocutor([
      recebida('oi', em(-20)),
      recebida('bom dia, tudo bem?', em(-12)),
      recebida('me envie 2 orcamentos do kit completo por favor', em(0)),
    ])
    expect(quadro.pistas).toBe(0)
    expect(quadro.familias).toEqual([])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })

  it('lista de pedido com dois itens é pedido, não menu', () => {
    expect(ehMenuNumerado('1 - camiseta preta P\n2 - bermuda jeans M')).toBe(false)
    expect(ehMenuNumerado('1 - camiseta P\n2 - bermuda M\n3 - cinto G')).toBe(true)
  })

  it('três mensagens depois de UM "em que posso ajudar?" são rajada, não cadência', () => {
    const quadro = avaliarInterlocutor([
      respostaDaIa('Bom dia! Em que posso ajudar?', em(-22)),
      recebida('oi', em(-20)),
      recebida('tudo bem?', em(-12)),
      recebida('queria um orcamento do kit completo', em(0)),
    ])
    expect(quadro.familias).toEqual([])
    expect(quadro.pistas).toBe(0)
  })

  it('o pingue-pongue com a IA conta cadência, mas cadência sozinha não veta', () => {
    const quadro = avaliarInterlocutor([
      respostaDaIa('Olá! Como posso ajudar você hoje?', em(-100)),
      recebida('1', em(-82)),
      respostaDaIa('Certo. Qual o valor da fatura?', em(-60)),
      recebida('2', em(-42)),
      respostaDaIa('Entendi. Confirma o pagamento agora?', em(-20)),
      recebida('3', em(0)),
    ])
    expect(quadro.familias).toEqual(['cadencia'])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })
})

describe('cliente engajado não é robô (#4714)', () => {
  it('pedido em lista de 3 itens com resposta em segundos não veta', () => {
    const quadro = avaliarInterlocutor([
      respostaDaIa('Perfeito! Qual modelo e tamanho?', em(0)),
      recebida(PEDIDO_EM_TRES, em(18)),
      respostaDaIa('Anotado! Confirma o CEP da entrega?', em(60)),
      recebida('01310-100, moro perto da paulista', em(80)),
      respostaDaIa('Fechado. Segue o link de pagamento.', em(130)),
      recebida('pago, obrigado!', em(148)),
    ])
    expect(quadro.familias).toEqual(['menu', 'cadencia'])
    expect(quadro.pistas).toBe(3)
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })

  it('agente com abertura fixa e cliente respondendo em segundos não veta', () => {
    const quadro = avaliarInterlocutor([
      respostaDaIa(`${ABERTURA}Em que posso ajudar?`, em(0)),
      recebida('oi, queria um orçamento', em(16)),
      respostaDaIa(`${ABERTURA}Claro! Qual o tamanho do espaço?`, em(60)),
      recebida('uns 60 metros quadrados', em(79)),
      respostaDaIa(`${ABERTURA}Ótimo, o kit médio atende.`, em(130)),
      recebida('pode mandar o valor?', em(147)),
    ])
    expect(quadro.familias).toEqual(['cadencia', 'molde_da_ia'])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })

  it('três perguntas com o mesmo começo são molde do cliente, e não completam a segunda família', () => {
    const quadro = avaliarInterlocutor([
      respostaDaIa('Posso ajudar com valores?', em(0)),
      recebida('quanto custa o kit basico de limpeza?', em(17)),
      respostaDaIa('O básico sai por 89 reais.', em(60)),
      recebida('quanto custa o kit medio de limpeza?', em(78)),
      respostaDaIa('O médio sai por 149 reais.', em(130)),
      recebida('quanto custa o kit premium de limpeza?', em(149)),
    ])
    expect(quadro.familias).toEqual(['molde', 'cadencia'])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })

  it('as mesmas três mensagens somam UMA família (repetição), não duas', () => {
    const quadro = avaliarInterlocutor([
      recebida('qual o horario de funcionamento?', em(0)),
      recebida('qual o horario de funcionamento?', em(90)),
      recebida('qual o horario de funcionamento?', em(240)),
    ])
    expect(quadro.pistas).toBe(3)
    expect(quadro.familias).toEqual(['repeticao'])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })

  it('paciente com abertura fixa repetindo a mesma pergunta não veta, rápido nem devagar', () => {
    const pergunta = 'qual o valor da limpeza com a dra ana?'
    const cena = (espera: number): MensagemDaAmostra[] => {
      const mensagens: MensagemDaAmostra[] = [
        respostaDaIa(`${ABERTURA}Em que posso ajudar?`, em(0)),
      ]
      let t = 0
      for (const resposta of [
        `${ABERTURA}A limpeza simples sai por 180 reais.`,
        `${ABERTURA}A limpeza profunda sai por 260 reais.`,
      ]) {
        t += espera
        mensagens.push(recebida(pergunta, em(t)))
        t += 40
        mensagens.push(respostaDaIa(resposta, em(t)))
      }
      mensagens.push(recebida(pergunta, em(t + espera)))
      return mensagens
    }

    // 20 s: cadência dispara para gente. 5 min: o paciente leu e voltou, sem cadência.
    const rapido = avaliarInterlocutor(cena(20))
    expect(rapido.familias).toEqual(['repeticao', 'cadencia', 'molde_da_ia'])
    expect(interlocutorEhAutomatico(rapido)).toBe(false)

    const devagar = avaliarInterlocutor(cena(300))
    expect(devagar.familias).toEqual(['repeticao', 'molde_da_ia'])
    expect(interlocutorEhAutomatico(devagar)).toBe(false)
  })
})

describe('conversa humana normal', () => {
  it('conversa longa, variada e em ritmo de gente nunca dispara', () => {
    const textos = [
      'bom dia, tudo bem? vi o anúncio de vocês no instagram',
      'queria saber se tem o modelo em azul e qual o prazo de entrega pra capital',
      'meu cep é 01310-100, moro perto da avenida paulista',
      'e vocês parcelam em quantas vezes no cartão?',
      'prefiro retirar na loja se der, consigo passar lá amanhã de manhã',
      'fechado, pode separar um pra mim então',
      'só uma dúvida: a garantia cobre troca de tamanho?',
      'ótimo, obrigado pelo atendimento!',
    ]
    const amostra: MensagemDaAmostra[] = textos.map((t, i) =>
      recebida(t, em(-(textos.length - i) * 180)),
    )
    amostra.push(
      respostaDaIa(
        'Bom dia! Temos sim, em azul e em preto. O prazo para a capital é de 2 dias úteis.',
        em(-1500),
      ),
      respostaDaIa(
        'Parcelamos em até 6x sem juros no cartão. A retirada na loja fica pronta no mesmo dia.',
        em(-900),
      ),
      respostaDaIa(
        'A garantia cobre troca de tamanho em até 30 dias, com a etiqueta no lugar.',
        em(-300),
      ),
    )

    const quadro = avaliarInterlocutor(amostra)
    expect(quadro.pistas).toBe(0)
    expect(quadro.familias).toEqual([])
    expect(interlocutorEhAutomatico(quadro)).toBe(false)
  })
})

describe('gate: estados', () => {
  it('ausente (não armado): passa sem olhar nada', () => {
    expect(avalia()).toEqual({ pass: true })
  })

  it('leitura falhou: passa com o motivo no trace', () => {
    expect(avalia({ naoConferido: true, pistas: 0, familias: [], recebidas: 0 })).toEqual({
      pass: true,
      skipped: 'nao_conferido',
    })
  })

  it('abaixo do limiar: passa', () => {
    expect(avalia({ naoConferido: false, pistas: 2, familias: ['menu'], recebidas: 2 })).toEqual({
      pass: true,
    })
  })
})
