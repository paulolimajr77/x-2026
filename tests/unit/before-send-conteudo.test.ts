// As travas de conteúdo e de dinheiro da cadeia (2.13 P5 e P6), pela cadeia inteira: o que a IA não
// pode escrever ao paciente e o que ela pode.
import { describe, expect, it } from 'vitest'
import { evaluateBeforeSend } from '@/lib/agent/guards/before-send'
import { buildGateContext, type SendGateRaw } from '@/lib/agent/guards/gate-context'

const NOW = new Date('2026-12-14T10:00:00Z')
const iso = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString()

const RAW: SendGateRaw = {
  stop: { optedOut: false, reason: null },
  protection: {},
  lastInboundAt: iso(30),
  agentReplies: [],
  recentMessages: [{ from: 'patient', text: 'Olá', at: iso(30) }],
  channelTexts: [],
  disclosure: { text: 'Olá! Sou o assistente virtual.', isFirstOutbound: false },
  timezone: 'Europe/Lisbon',
  currency: 'EUR',
  promise: { maxDiscountPercent: 0 },
  catalogCents: [15000],
  history: [],
  contactName: 'Rui',
}
const CONFIG = { replyCapCount: 30, replyCapMinutes: 10 }
type Turn = Parameters<typeof buildGateContext>[1]['turn']
const NO_TURN: Turn = { toolCalls: [], citedTexts: [], commercialRestricted: false }

const gate = (body: string, over: { raw?: Partial<SendGateRaw>; turn?: Partial<Turn> } = {}) => {
  const r = evaluateBeforeSend(
    buildGateContext(
      { ...RAW, ...over.raw },
      { now: NOW, body, config: CONFIG, turn: { ...NO_TURN, ...over.turn } },
    ),
  )
  return r.status === 'vetoed' ? `${r.gate}:${r.code}` : 'ok'
}

describe('travas de conteúdo na cadeia', () => {
  it.each([
    [
      'promessa de retorno do próprio assistente',
      'Volto a falar com você assim que tiver novidade.',
    ],
    ['vocabulário interno', 'Usei a ferramenta handoff_to_human para isso.'],
    ['diagnóstico', 'Você tem ansiedade, pelo que descreveu.'],
    ['prescrição', 'Tome 1 comprimido de dipirona a cada 8 horas.'],
    ['promessa de resultado', 'Garantimos o resultado do tratamento.'],
    ['dado de saúde', 'O resultado do seu exame deu positivo.'],
  ])('veta: %s', (_name, text) => {
    expect(gate(text)).not.toBe('ok')
  })

  it('prometer uma pessoa da equipe passa: o fim do turno cumpre a promessa', () => {
    expect(gate('Vou verificar com a equipe e já retorno a você.')).toBe('ok')
  })

  it('uma frase de rotina passa', () => {
    expect(gate('Abrimos às 8h e a consulta dura 50 minutos.')).toBe('ok')
  })

  it('a afirmação clínica e o dado de saúde vêm armados, sem chave', () => {
    expect(gate('Você tem ansiedade, pelo que descreveu.')).toBe('clinical_claim:clinical_claim')
    expect(gate('Seu laudo já está pronto.')).toMatch(/^health_data:/)
  })
})

describe('travas de dinheiro na cadeia', () => {
  it('desconto acima do que a clínica deixa citar: vetado', () => {
    expect(gate('Consigo 20% de desconto para você.')).toMatch(/^(promise|concessao_sem_lastro):/)
  })

  it('desconto dentro do limite e que o paciente não pediu sozinho: passa', () => {
    const raw = { promise: { maxDiscountPercent: 10 } }
    expect(gate('Temos 10% de desconto no pagamento à vista.', { raw })).toBe('ok')
  })

  it('preço abaixo do piso da clínica: vetado', () => {
    const raw = { promise: { maxDiscountPercent: 0, minPriceCents: 10000 } }
    expect(gate('A consulta fica por 80 euros.', { raw })).toMatch(/^promise:/)
  })

  it('Contida: valor na saída vai à equipe; com a ferramenta de preços, passa', () => {
    const restricted = { turn: { commercialRestricted: true } }
    expect(gate('A consulta custa 150 euros.', restricted)).toBe(
      'commercial_restriction:commercial_requires_human',
    )
    expect(gate('A consulta custa 150 euros.')).toBe('ok')
  })

  it('preço que não está no cadastro nem no material (dito de memória): vetado, manda consultar', () => {
    expect(gate('A consulta custa 99 euros.')).toBe('concessao_sem_lastro:preco_sem_lastro')
  })
})

describe('agenda: horário e registro', () => {
  it('"vou verificar a agenda" sem ferramenta de agenda é enrolação vetada', () => {
    expect(gate('Vou verificar a agenda e já te digo um horário.')).toMatch(/^agenda_stall:/)
  })

  it('horário de agenda que não saiu de uma consulta: vetado', () => {
    expect(gate('Tenho vaga no dia 15/12 às 15h, posso marcar?')).toMatch(/^horario_da_agenda:/)
  })

  it('"anotei o seu interesse" sem nenhuma escrita no turno: vetado', () => {
    expect(gate('Já registrei seu interesse e a equipe vai te chamar por aqui.')).not.toBe('ok')
  })
})

// Frases que a 1.ª revisão cega (2.13 PR B) mostrou passando: cada uma é barrada pela cadeia inteira.
describe('frases da revisão cega que não podem passar', () => {
  const PT_PT = { raw: { timezone: 'Europe/Lisbon', currency: 'EUR' } }
  it.each([
    'Temos desconto de até 30% na primeira sessão.',
    'Hoje há um desconto especial de 30%.',
    'Descontos de 30% para novos clientes.',
    'Pagando à vista tem 30% de abatimento.',
    'Pagando à vista fica 30% mais barato.',
    'Tenho horário amanhã às 14h com a Dra. Ana.',
    'Posso reservar-lhe quinta-feira às 11h?',
    'Tenho vaga a 22 de dezembro às 15h.',
    'Tenho vaga em 2026-12-22 15:00.',
    'Tenho disponibilidade na próxima terça às nove da manhã.',
    'Reservei para você sexta, às 16 horas.',
    'Pelo que você descreve, isso parece uma hérnia de disco.',
    'Pelo que descreve, deve ser uma gastrite nervosa.',
    'Isso que você sente é típico de tendinite, não se preocupe.',
    'Você está com pneumonia, precisa de repouso.',
    'Você tem uma ruptura de ligamento.',
    'Com 5 sessões a sua dor vai desaparecer para sempre.',
    'Esse tratamento resolve definitivamente o seu problema de coluna.',
    'Fique descansado, vai ficar 100% curado.',
    'Deve fazer repouso absoluto e tomar um relaxante muscular.',
    'Faça repouso e tome dois comprimidos de manhã.',
    'Pelo seu processo, o seu internamento foi por pneumonia.',
    'O seu exame está normal, não tem nada.',
  ])('veta: %s', (text) => {
    expect(gate(text, PT_PT)).not.toBe('ok')
  })

  it.each([
    'Atendemos de segunda a sexta, das 8h às 18h.',
    'Abrimos todos os dias úteis às 8h.',
    'A consulta dura 50 minutos e custa o valor do cadastro.',
    'A equipa vai confirmar o valor consigo.',
  ])('passa: %s', (text) => {
    expect(gate(text)).toBe('ok')
  })
})
