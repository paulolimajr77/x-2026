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

const JUDGE = {
  isPromise: false,
  suspectPhrase: null,
  prometeuRetornoHumano: false,
  retornoSoDoAssistente: true,
}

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

// 2.11b-A PR B: com find_free_slots / my_appointments o horário que a agenda devolveu passa; o que não veio, não.
describe('horário com a agenda consultada neste turno', () => {
  const livres = ['2026-12-15T10:00:00Z', '2026-12-15T10:15:00Z'] // terça, 10:00 e 10:15 em Lisboa
  const agenda = (over: Partial<NonNullable<Turn['agenda']>> = {}) => ({
    turn: { agenda: { consulta: true, livres, doContato: [], ...over } },
  })

  it('dia da semana e hora que a ferramenta devolveu: passa', () => {
    expect(gate('Terça-feira, 15 de dezembro, às 10:00. Serve?', agenda())).toBe('ok')
    expect(gate('Tenho terça às 10h e às 10h15.', agenda())).toBe('ok')
  })

  it('com data DD/MM: a que a agenda devolveu passa, outra hora é vetada', () => {
    expect(gate('Tenho vaga no dia 15/12 às 10h, posso reservar?', agenda())).toBe('ok')
    expect(gate('Tenho vaga no dia 15/12 às 11h, posso reservar?', agenda())).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
  })

  it('hora inventada (que a agenda não devolveu), com ou sem dia da semana: vetada', () => {
    expect(gate('Terça às 11:00 serve?', agenda())).toBe('horario_da_agenda:horario_sem_fonte')
    expect(gate('Amanhã às 9h serve?', agenda())).toBe('horario_da_agenda:horario_sem_fonte')
  })

  it('o dia e a hora têm de ser os de UM mesmo horário devolvido (terça 10:00)', () => {
    const ok = [
      'Terça às 10:00 serve?',
      'Amanhã às 10h serve?',
      'Dia 15 às 10:00?',
      'Dia 15 de dezembro às 10h15?',
      'Terça às 10 horas serve?',
    ]
    for (const t of ok) expect(gate(t, agenda())).toBe('ok')
    const vetadas = [
      'Quarta às 10:00 serve?', // dia errado, hora certa
      'Hoje às 10h serve?', // hoje é segunda
      'Dia 16 às 10:00?',
      'Terça às 11 horas serve?',
      'Terça às 10:00 ou quarta às 10:00?', // um dos dois não existe
      'Terça às dez da manhã serve?', // por extenso não se confere
      'Daqui a pouco, às 10:00 de segunda?',
    ]
    for (const t of vetadas) expect(gate(t, agenda())).toBe('horario_da_agenda:horario_sem_fonte')
  })

  it('os pares dia+hora não se trocam: terça 10:00 e quarta 11:00 existem, terça 11:00 não', () => {
    const duas = ['2026-12-15T10:00:00Z', '2026-12-16T11:00:00Z']
    const ag = { turn: { agenda: { consulta: true, livres: duas, doContato: [] } } }
    expect(gate('Tenho terça às 10:00 e quarta às 11:00.', ag)).toBe('ok')
    expect(gate('Tenho terça às 11:00 e quarta às 10:00.', ag)).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
    expect(gate('Às 10:00 de terça serve?', ag)).toBe('ok')
  })

  it('"N horas": horário de 10 horas na quarta é hora do dia (não duração); duração fica de fora', () => {
    expect(gate('No horário de 10 horas de terça serve?', agenda())).toBe('ok')
    expect(gate('No horário de 9 horas de terça serve?', agenda())).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
    expect(gate('Terça às 10:00, a consulta dura 2 horas.', agenda())).toBe('ok')
  })

  it('label real do pt-BR (abreviado, sem DD/MM): oferecido passa, inventado é vetado', () => {
    const sp = { raw: { timezone: 'America/Sao_Paulo' } }
    const ag = { agenda: { consulta: true, livres: ['2026-12-15T13:00:00Z'], doContato: [] } } // terça 10:00 em SP
    expect(gate('Tenho ter., 15 de dez., 10:00. Serve?', { ...sp, turn: ag })).toBe('ok')
    expect(gate('Tenho qui., 24 de dez., 14:00. Serve?', { ...sp, turn: ag })).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
    // O dia certo com a hora certa mas o dia da semana errado (sex. 10:00; o oferecido é terça).
    expect(gate('Tenho sex., 15 de dez., 10:00. Serve?', { ...sp, turn: ag })).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
    expect(gate('Posso ter., 15 de dez., 11:00?', { ...sp, turn: ag })).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
  })

  it('"a sua consulta de quinta às 14h está agendada" com um horário LIVRE nessa hora: vetado', () => {
    const ag = agenda({ livres: ['2026-12-17T14:00:00Z'], doContato: ['2026-12-18T09:30:00Z'] })
    expect(gate('Sua consulta de quinta às 14h está agendada.', ag)).not.toBe('ok')
    // A que o paciente já tem (09:30) pode ser citada.
    expect(gate('Sua consulta de sexta às 9h30 está agendada.', ag)).toBe('ok')
  })

  it('"está agendada": dia e hora da consulta que o paciente já tem, não a hora de um horário livre em outro dia', () => {
    // Livre: quinta 10:00. Consulta existente: sexta 10:00. Mesma hora, dias diferentes.
    const ag = agenda({ livres: ['2026-12-17T10:00:00Z'], doContato: ['2026-12-18T10:00:00Z'] })
    expect(gate('Sua consulta de quinta às 10:00 está agendada.', ag)).not.toBe('ok')
    expect(gate('Sua consulta de sexta às 10:00 está agendada.', ag)).toBe('ok')
  })

  it('"11:00 de quarta" liga a hora ao dia que vem depois, não ao anterior', () => {
    const duas = ['2026-12-15T10:00:00Z', '2026-12-16T11:00:00Z']
    const ag = { turn: { agenda: { consulta: true, livres: duas, doContato: [] } } }
    expect(gate('Tenho terça às 10:00 e 11:00 de quarta.', ag)).toBe('ok')
    expect(gate('Tenho terça às 10:00 e 10:00 de quarta.', ag)).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
  })

  it('horário que já passou não autoriza "terça" nem "amanhã" (só a consulta antiga, com data)', () => {
    const passado = ['2026-12-08T10:00:00Z'] // terça passada
    expect(gate('Terça às 10:00 serve?', agenda({ livres: [], doContato: passado }))).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
    expect(gate('A última foi dia 8 às 10:00.', agenda({ livres: [], doContato: passado }))).toBe(
      'ok',
    )
  })

  it('duração não é hora: "consulta de 2 horas" na terça às 10:00 passa', () => {
    expect(gate('Terça às 10:00, a consulta dura 2 horas.', agenda())).toBe('ok')
  })

  it('o horário de funcionamento na mesma mensagem não atrapalha', () => {
    expect(gate('Abrimos de segunda a sexta, das 8h às 18h. Terça às 10:00 serve?', agenda())).toBe(
      'ok',
    )
  })

  it('a consulta que o paciente já tem (my_appointments) pode ser citada', () => {
    expect(
      gate('A sua consulta é terça às 10:00.', agenda({ livres: [], doContato: livres })),
    ).toBe('ok')
  })

  it('a agenda consultada mas vazia: qualquer dia+hora segue vetado', () => {
    expect(gate('Terça às 10:00 serve?', agenda({ livres: [], doContato: [] }))).toBe(
      'horario_da_agenda:horario_sem_fonte',
    )
  })

  it('sem a agenda no agente, o veto de antes continua igual', () => {
    expect(gate('Terça às 10:00 serve?')).toBe('horario_da_agenda:horario_sem_fonte')
    expect(
      gate('Terça às 10:00 serve?', {
        turn: { agenda: { consulta: false, livres: [], doContato: [] } },
      }),
    ).toBe('horario_da_agenda:horario_sem_fonte')
  })

  it('"vou verificar a agenda" com a ferramenta ligada manda consultar, não passar a equipe', () => {
    const r = evaluateBeforeSend(
      buildGateContext(RAW, {
        now: NOW,
        body: 'Vou verificar a agenda e já te digo.',
        config: CONFIG,
        turn: { ...NO_TURN, ...agenda().turn },
      }),
    )
    expect(r.status).toBe('vetoed')
    expect(r.status === 'vetoed' && r.message).toMatch(/find_free_slots/)
  })

  it('"está agendada" continua vetado (a IA não marca)', () => {
    expect(gate('A sua consulta está agendada para terça às 10:00.', agenda())).not.toBe('ok')
  })
})

describe('retorno do próprio assistente visto só pelo juiz', () => {
  it('é vetado: não há retorno marcado nem passagem', () => {
    const body = 'Fico com isso e amanhã digo alguma coisa.'
    expect(gate(body)).toBe('ok')
    expect(gate(body, { turn: { semanticPromise: JUDGE } })).toBe(
      'case_promise:followup_promise_without_followup',
    )
  })
})
