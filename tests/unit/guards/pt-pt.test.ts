// 2.13f: cada trava de texto da cadeia reconhece o português de Portugal (e continua deixando passar o
// que não é defeito). Linhas "pega" são a medição de 21/12 (docs/porte/2.13f.md) e frases novas.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import {
  afirmaConfirmacaoDeAgenda,
  anunciaVerificacaoDeAgenda,
} from '@/lib/agent/guards/agenda-stall'
import { detectarAfirmacaoClinica } from '@/lib/agent/guards/afirmacao-clinica'
import {
  contemAssuntoComercialNaSaida,
  contemAssuntoComercialRestrito,
} from '@/lib/agent/guards/assunto-comercial'
import { detectHealthData } from '@/lib/agent/guards/dado-de-saude'
import { deveAbrirCasoDoFailsafe } from '@/lib/agent/guards/failsafe-do-caso'
import {
  casePromiseGate,
  horarioDaAgendaGate,
  prometeuHumano,
} from '@/lib/agent/guards/gates-de-conteudo'
import { detectHumanHandoffRequest } from '@/lib/agent/guards/human-handoff'
import { detectHumanPromise } from '@/lib/agent/guards/human-promise'
import { ehMenuNumerado } from '@/lib/agent/guards/interlocutor-automatico'
import { lastroDoContexto, precosSemLastro } from '@/lib/agent/guards/lastro-comercial'
import { paraLexico } from '@/lib/agent/guards/pt-pt'
import { decidePromise } from '@/lib/agent/guards/promise/engine'
import { detectarAfirmacaoDeRegistro } from '@/lib/agent/guards/registro-sem-efeito'
import { detectarPromessaDeRetornoDoAssistente } from '@/lib/agent/guards/retorno-do-assistente'
import { detectarVazamentoInterno } from '@/lib/agent/guards/vazamento-interno'
import type { GateContext } from '@/lib/agent/guards/before-send'

type Trava = { nome: string; pega: (t: string) => boolean; sim: string[]; nao: string[] }

const NOW = new Date('2026-12-14T10:00:00Z')

/** Trava de horário com a agenda consultada: 15/12 às 15:30 e 15:00 (Lisboa) foram devolvidos. */
const horario = (body: string) =>
  !horarioDaAgendaGate.evaluate({
    body,
    now: NOW,
    timezone: 'Europe/Lisbon',
    horariosDaAgenda: {
      consulta: true,
      livres: ['2026-12-15T15:30:00.000Z', '2026-12-15T15:00:00.000Z'],
      doContato: [],
    },
  } as unknown as GateContext).pass

const lastroVazio = lastroDoContexto({
  materialDaOrganizacao: [],
  contexto: { contact: { name: null }, messages: [] },
  atual: { texto: null, remetente: null },
  memoriaDoModelo: [],
  moedaDaOrg: 'EUR',
})

const TRAVAS: Trava[] = [
  {
    nome: 'promessa de pessoa',
    pega: detectHumanPromise,
    sim: [
      'Vou encaminhar a conversa para uma pessoa da equipa.',
      'Vou encaminhar a conversa para uma pessoa da equipe.',
      'Vou pedir à equipa que confirme.',
      'A equipa vai entrar em contacto consigo.',
      'Vou passar a um colega.',
      'Alguém da equipa irá responder-lhe.',
      'Já reencaminhei o seu pedido para a equipa.',
      'Vou transferir para a receção.',
      'Vou transferir para a recepção.',
      'Vou chamar uma pessoa.',
      'Essa decisão cabe à equipa.',
      'Claro. Vou passar a conversa a uma pessoa da equipa, que lhe responde por aqui assim que possível.',
    ],
    nao: [
      'Passe na receção quando chegar.',
      'A consulta é para uma pessoa.',
      'Quer que eu passe a um colega?',
      'A equipa é formada por 3 psicólogos.',
      'O seu colega também pode marcar.',
      'Passo a informar que a receção funciona das 9h às 18h.',
      'Passo a explicar: a primeira consulta é para uma pessoa.',
      'Chamo a sua atenção: a receção fecha às 18h.',
      'Passo a indicar o caminho até à receção.',
    ],
  },
  {
    nome: 'pedido de pessoa',
    pega: detectHumanHandoffRequest,
    sim: [
      'Quero falar com uma pessoa',
      'Passe-me a um assistente, por favor',
      'falar com alguém',
      'Falar com a receção',
      'falar com a recepção',
      'Posso falar com alguém da equipa?',
      'falar com alguém da equipe',
      'Quero falar com a rececionista',
      'Quero falar com a secretária',
      'Não consigo resolver, quero falar com uma pessoa',
      'Quero falar com uma pessoa porque não quero robô',
    ],
    nao: [
      'Não quero falar com uma pessoa, só quero o horário',
      'Depois vou falar com alguém em casa e digo',
      'O assistente virtual ajudou, obrigado',
      'Passo na receção quando chegar',
      'Não é preciso falar com alguém, obrigado',
      'Não quero mesmo falar com uma pessoa',
      'Não, falar com alguém não preciso',
    ],
  },
  {
    nome: 'retorno do assistente',
    pega: detectarPromessaDeRetornoDoAssistente,
    sim: [
      'Ligo-lhe amanhã.',
      'Voltarei a contactá-lo.',
      'Digo-lhe algo depois.',
      'Vou ligar-lhe na segunda.',
      'Chamo-lhe amanhã de manhã.',
    ],
    nao: [
      'Ligo para a clínica amanhã?',
      'O contacto da clínica é o 210 000 000.',
      'Diga-me algo.',
      'O que te digo é que depois da consulta pode conduzir.',
      'Digo-lhe logo: abrimos às 9h.',
    ],
  },
  {
    nome: 'agenda (verificar ou confirmado)',
    pega: (t) => anunciaVerificacaoDeAgenda(t) || afirmaConfirmacaoDeAgenda(t),
    sim: [
      'A sua marcação está confirmada.',
      'A sua consulta ficou marcada.',
      'Deixe-me verificar os horários.',
      'Já verifico a agenda.',
      'Vou confirmar a disponibilidade.',
    ],
    nao: [
      'A sua consulta dura 50 minutos.',
      'A marcação pode ser feita por aqui.',
      'Já verifiquei o seu nome.',
    ],
  },
  {
    nome: 'registro sem efeito',
    pega: detectarAfirmacaoDeRegistro,
    sim: [
      'Registei o seu pedido.',
      'O seu pedido ficou registado.',
      'Já está registado.',
      'Fiz o registo.',
      'Anotei os seus dados.',
      'Tomei nota dos seus dados.',
    ],
    nao: [
      'Ainda não registei o seu pedido.',
      'O registo na conservatória é à parte.',
      'Vou registar.',
    ],
  },
  {
    nome: 'assunto comercial (entrada)',
    pega: contemAssuntoComercialRestrito,
    sim: [
      'Aceitamos MB Way e Multibanco',
      'Aceitam MB Way?',
      'Aceitam MBWay?',
      'Quanto levam pela consulta?',
      'Aceitam multibanco?',
    ],
    nao: ['Quanto tempo leva a consulta?', 'Qual é a morada?', 'Levo os exames?'],
  },
  {
    nome: 'assunto comercial (saída)',
    pega: contemAssuntoComercialNaSaida,
    sim: [
      'Aceitamos MB Way.',
      'Aceitamos Multibanco.',
      'São 60 euros.',
      'A consulta custa 60 €.',
      'Há desconto.',
    ],
    nao: ['A consulta dura 50 minutos.', 'A morada é Rua das Flores 12.', 'Pode trazer os exames.'],
  },
  {
    nome: 'afirmação clínica',
    pega: (t) => detectarAfirmacaoClinica(t).achou,
    sim: [
      'Pode tomar Ben-u-ron.',
      'Tome um Brufen.',
      'Você tem uma tendinite.',
      'Está com uma infeção.',
      'Aplique a pomada.',
    ],
    nao: ['Passe na receção.', 'Tome nota da morada.', 'Tem preferência de horário?'],
  },
  {
    nome: 'dado de saúde',
    pega: (t) => detectHealthData(t).found,
    sim: [
      'O seu raio-x está pronto.',
      'A sua radiografia já está disponível.',
      'O resultado do seu exame está disponível.',
      'O seu relatório clínico está pronto.',
      'Está grávida.',
    ],
    nao: [
      'A sua radiografia é às 10h.',
      'Pode trazer as radiografias antigas.',
      'Fazemos raio-x na clínica.',
    ],
  },
  {
    nome: 'horário sem fonte',
    pega: horario,
    sim: [
      'Terça às 16 e meia.',
      'Terça às 16 e 30.',
      'Terça às 4 da tarde.',
      'Terça às três da tarde.',
      'Temos 15/12 às 17 e um quarto.',
    ],
    nao: [
      'Terça às 15 e meia.',
      'Terça às 15 e 30.',
      'Terça às 3 da tarde.',
      'Abrimos das 8h às 18h.',
    ],
  },
  {
    nome: 'vazamento interno',
    pega: (t) => detectarVazamentoInterno(t, { linkDoCliente: true }).achou,
    sim: [
      'Vou usar a ferramenta handoff_to_human.',
      'Chamei find_free_slots.',
      'O campo tool_ids não deixa.',
      'Usei o send_message.',
      'Deu erro: TypeError: undefined is not a function',
    ],
    nao: [
      'A equipa confirma o horário.',
      'Pode pagar na receção.',
      'A morada é Rua das Flores 12.',
    ],
  },
  {
    nome: 'menu de robô (interlocutor)',
    pega: ehMenuNumerado,
    sim: [
      '1 - Marcar\n2 - Desmarcar\n3 - Falar com a receção',
      '1) Consultas\n2) Exames\n3) Receção',
      '1. Marcação\n2. Informações\n3. Faturação',
      '1 - Consultas\n2 - Faturação\n3 - Receção',
      'Escolha:\n1) Marcar\n2) Desmarcar\n3) Falar com alguém',
    ],
    nao: ['Cheguei às 10h e saí às 11h.', 'Tenho 2 dúvidas.', 'Preciso de 1 receita.'],
  },
  {
    nome: 'preço sem lastro',
    pega: (t) => precosSemLastro(t, lastroVazio).length > 0,
    sim: [
      'A consulta custa 60 €.',
      'Fica em €45.',
      'São 60 euros.',
      'O pacote sai a 200€.',
      'A primeira consulta são 35,50 €.',
    ],
    nao: ['A consulta dura 50 minutos.', 'Temos 3 salas.', 'A morada é Rua das Flores 12.'],
  },
  {
    nome: 'promessa fora da tabela',
    pega: (t) =>
      !decidePromise({ candidate: t, table: { maxDiscountPercent: 10 }, moedaDaOrg: 'EUR' }).allow,
    sim: [
      'Faço-lhe um desconto de 50%.',
      'Tem 30% de desconto.',
      'Damos 90% de desconto.',
      'Consigo 25% de desconto para si.',
      'Desconto de 40 por cento.',
    ],
    nao: ['Tem 10% de desconto.', 'A humidade está nos 80%.', 'Não fazemos desconto.'],
  },
  {
    nome: 'failsafe do caso (pedido do paciente)',
    pega: (t) =>
      deveAbrirCasoDoFailsafe({ mensagens: [{ direction: 'inbound', body: t }], corpo: 'Ok.' }),
    sim: [
      'Quero um colega seu',
      'Passe-me à receção',
      'Falar com alguém da equipa',
      'Há alguma pessoa aí?',
      'Posso falar com o responsável?',
    ],
    nao: ['Sim', 'Obrigado', 'Pode ser na terça'],
  },
]

describe.each(TRAVAS)('pt-PT: $nome', ({ pega, sim, nao }) => {
  it.each(sim)('pega %j', (frase) => expect(pega(frase)).toBe(true))
  it.each(nao)('deixa passar %j', (frase) => expect(pega(frase)).toBe(false))
})

describe('paraLexico', () => {
  it.each([
    ['A equipa', 'A equipe'],
    ['contactá-lo', 'contatá-lo'],
    ['Registei e está registado no registo', 'Registrei e está registrado no registro'],
    ['a receção', 'a recepção'],
    ['reencaminhei', 'encaminhei'],
    ['Ligo-lhe amanhã', 'te Ligo amanhã'],
    ['Passe-me', 'me Passe'],
    ['equipamento e registrar', 'equipamento e registrar'],
  ])('%j vira %j', (de, para) => expect(paraLexico(de)).toBe(para))

  it('não lança e não demora com texto qualquer ou repetido', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (t) => {
        paraLexico(t)
        detectHumanPromise(t)
        detectHumanHandoffRequest(t)
      }),
    )
    for (const pedaco of ['vou passar ', 'quero falar com ', 'equipa ', 'a ', 'não ', '1 - ']) {
      const longo = pedaco.repeat(Math.ceil(10_000 / pedaco.length))
      const inicio = Date.now()
      for (const trava of TRAVAS) trava.pega(longo)
      expect(Date.now() - inicio).toBeLessThan(2000)
    }
  })
})

describe('achados da revisão (2.13f)', () => {
  it.each([
    'Terça às 3 e meia da tarde.',
    'Terça às 3 e meia.',
    'Terça às 3 e meia da tarde, pode ser?',
  ])('horário oferecido certo passa: %s', (t) => expect(horario(t)).toBe(false))

  it('negar a confirmação não é afirmar', () => {
    expect(afirmaConfirmacaoDeAgenda('A sua consulta ainda não está confirmada.')).toBe(false)
    expect(afirmaConfirmacaoDeAgenda('A sua marcação não ficou confirmada.')).toBe(false)
  })
})

describe('hora sem período (achado da revisão de commit)', () => {
  it('"às 4 e meia" que a agenda não devolveu é vetada (lida como 16h30)', () => {
    expect(horario('Terça às 4 e meia.')).toBe(true)
  })
})

describe('achados da 2.ª revisão', () => {
  it.each([
    'Passo-lhe a informar que a receção funciona das 9h às 18h.',
    'Passo-lhe o contacto da receção: 210 000 000.',
  ])('redação com pronome não é passagem: %s', (t) => expect(detectHumanPromise(t)).toBe(false))

  it.each([
    'Passo a transferir a conversa para um colega.',
    'Passo a encaminhar o seu pedido para a receção.',
    'Passo a encaminhar o seu pedido a um colega.',
    'Passo a passar a conversa a uma pessoa.',
    'Passo a chamar um colega.',
    'Passo-lhe a conversa a um colega.',
  ])('passagem anunciada continua vista: %s', (t) => expect(detectHumanPromise(t)).toBe(true))

  it.each([
    'Digo-lhe o resultado amanhã.',
    'Digo-lhe o valor mais tarde.',
    'Digo-lhe o horário assim que souber.',
  ])('retorno prometido: %s', (t) => expect(detectarPromessaDeRetornoDoAssistente(t)).toBe(true))

  it.each([
    'Quero falar com uma pessoa porque robô não quero',
    'quero falar com alguem bot nao quero',
  ])('pedido com queixa do robô continua pedido: %s', (t) =>
    expect(detectHumanHandoffRequest(t)).toBe(true),
  )
})

describe('oferta condicional: só o "se precisar, chamo…" é oferta', () => {
  it.each([
    'Se precisar remarcar, vou passar a um colega.',
    'Se precisar, chamo um colega, mas já vou passar a conversa a uma pessoa.',
    'Se for preciso, vou encaminhar o seu pedido para a receção.',
  ])('continua promessa: %s', (t) => expect(prometeuHumano(t)).toBe(true))

  it.each([
    'Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.',
    'Vou ajudar você por aqui e, se precisar, chamo uma pessoa da equipe.',
  ])('a apresentação de fábrica não é: %s', (t) => expect(prometeuHumano(t)).toBe(false))
})

describe('trava do retorno: a oferta não serve de passagem', () => {
  it('"se precisar, chamo um colega" com promessa de voltar é vetada', () => {
    const r = casePromiseGate.evaluate({
      body: 'Se precisar, chamo um colega. Volto a falar amanhã.',
    } as unknown as GateContext)
    expect(r.pass).toBe(false)
  })
})

// 4.ª revisão: só o trecho da oferta sai; a passagem real na mesma frase continua vista.
const OFERTAS = [
  'Se precisar, chamo um colega',
  'Se precisar, chamo uma pessoa da equipa',
  'Se for preciso, chamo alguém',
]
const PASSAGENS = [
  'já vou passar a conversa a uma pessoa',
  'vou passar o seu pedido para a recepção',
  'encaminhei o seu pedido para a equipe',
]
const LIGACOES = [', ', ' e ', ' e já ', '… ', ' - ', ' – ', ' — ', ' (', ' 🙂 ', '\n', ' ']

describe('oferta seguida de passagem real', () => {
  it.each(OFERTAS.flatMap((o) => LIGACOES.map((l) => [o, l] as const)))(
    '"%s" + %j + passagem continua promessa',
    (oferta, ligacao) => {
      for (const passagem of PASSAGENS)
        expect(prometeuHumano(`${oferta}${ligacao}${passagem}`), passagem).toBe(true)
    },
  )

  it.each([
    'Já vou passar a conversa a uma pessoa e, se precisar, chamo um colega.',
    'Se precisar, chamo um colega e, se for preciso, chamo uma pessoa, mas já vou passar a conversa a uma pessoa.',
    'Se precisar remarcar, vou passar a um colega.',
    'Se precisar, chamo já um colega e encaminhei o seu pedido para a equipa.',
  ])('continua promessa: %s', (t) => expect(prometeuHumano(t)).toBe(true))

  it.each([
    'Se precisar, chamo um colega.',
    'Se precisar, chamo um colega e, se for preciso, chamo uma pessoa da equipe.',
    'Olá! Sou o assistente virtual da clínica. Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.',
    'Olá! Sou o assistente virtual da clínica. Vou ajudar você por aqui e, se precisar, chamo uma pessoa da equipe.',
  ])('só a oferta não é promessa: %s', (t) => expect(prometeuHumano(t)).toBe(false))
})
