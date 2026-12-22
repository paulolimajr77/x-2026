// Pedido explícito de atendimento humano (porte do Deskcomm lib/agent-engine/agent/human-handoff.ts, só o detector e a guarda contra robô).
import { paraLexico } from './pt-pt'

/**
 * Normaliza para a detecção determinística: minúsculas + sem acento (NFD) — os padrões
 * abaixo são escritos sem acento, então "atendente"/"consultor" casam com/sem diacrítico.
 */
function normalize(text: string): string {
  return paraLexico(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
}

/**
 * Padrões PT-BR CONSERVADORES de pedido explícito de atendimento humano (evita falso
 * positivo: exige o verbo de contato + o alvo humano, ou expressões inequívocas). Rodam
 * sobre o texto normalizado (sem acento). Expressão que só NOMEIA o atendimento humano,
 * sem pedir, não casa: o turno segue para o modelo (issue 5631).
 */
const HUMAN_HANDOFF_PATTERNS: readonly RegExp[] = [
  /\b(?:falar|conversar)\s+com\s+(?:um[a]?\s+)?(?:atendente|humano|pessoa|gente|consultor|vendedor|representante|responsavel)\b/,
  /\bme\s+(?:passa|passe|transfere|transfira|encaminha|encaminhe|manda|mande)\s+(?:pra|para|pro)\s+(?:um[a]?\s+)?(?:atendente|humano|pessoa|gente|setor|comercial)\b/,
  // "atendimento humano" só é PEDIDO com intenção junto (issue 5631): a expressão
  // solta casava a fala DESCRITIVA do lead ("estamos com o atendimento humano nos
  // horários tranquilos") e passava a conversa antes do modelo. Sem intenção, o
  // turno segue para o modelo, que tem a tool `request_human_handoff` e decide.
  //   - verbo de vontade/necessidade: "quero / preciso do / prefiro … atendimento humano";
  /(?<!\bnao\s)\b(?:quero|queria|gostaria\s+de|prefiro|preferia|preciso\s+d[eo]|precisava\s+d[eo]|solicito|peco)\s+(?:um\s+|o\s+)?atendimento\s+humano\b/,
  //   - encaminhamento: "me passa pro / me transfere para o atendimento humano";
  /\bme\s+(?:passa|passe|passar|transfere|transfira|transferir|encaminha|encaminhe|encaminhar|manda|mande|mandar|coloca|coloque|colocar)\s+(?:pra|para|pro|ao|no)\s+(?:o\s+)?atendimento\s+humano\b/,
  //   - contato: "falar com o atendimento humano";
  /\b(?:falar|conversar)\s+com\s+(?:o\s+|um\s+)?atendimento\s+humano\b/,
  //   - chamado no INÍCIO da frase: "chama o atendimento humano", "cadê o atendimento humano?".
  //     A âncora impede "a gente chama o atendimento humano de suporte" (descrição);
  /(?:^|[.!?,]\s*)\W*(?:(?:pode|poderia|consegue)\s+)?(?:me\s+)?(?:chama|chame|chamar|aciona|acione|acionar|cade)\s+(?:o\s+|um\s+)?atendimento\s+humano\b/,
  //   - a mensagem INTEIRA é o pedido: "Atendimento humano", "por favor atendimento humano", "atendimento humano urgente";
  /^\W*(?:(?:oi|ola|bom\s+dia|boa\s+tarde|boa\s+noite|por\s+favor)\W+)?atendimento\s+humano(?:\W+(?:por\s+favor|pf|pfv|pfvr|agora|urgente|ja))*\W*$/,
  //   - a mensagem ABRE com a pergunta: "tem atendimento humano?", "vcs tem atendimento humano? preciso…".
  //     Pergunta respondida na sequência ("Tem atendimento humano? Temos sim…") é descrição.
  /^\W*(?:(?:voces|vcs|vc)\s+)?(?:tem|teria|existe|ha)\s+(?:algum\s+|um\s+|o\s+)?atendimento\s+humano(?:\s+(?:ai|aqui))?\s*\?(?![?!\s]*(?:temos|sim|nao|claro|tem\s+(?:sim|nao))\b)/,
  /\b(?:atendente|humano|pessoa)\s+de\s+verdade\b/,
  // 2.13f (o Deskcomm não tem): alguém, receção, colega, assistente, equipe. Só com intenção ou
  // abrindo a frase: "depois vou falar com alguém em casa" não é pedido.
  /(?:^|[.!?,]\s*|\b(?:quero|queria|gostaria\s+de|gostava\s+de|preciso(?:\s+de)?|posso|pode|podia|prefiro|solicito)\s+)(?:falar|conversar)\s+com\s+(?:(?:um|uma|o|a)\s+)?(?:(?:alguem|pessoa)\s+da\s+equipe|alguem|recepcao|recep?cionista|secretaria|colega|assistente(?!\s+virtual)|equipe|atendente)\b/,
  /\bme\s+(?:passa|passe|transfere|transfira|encaminha|encaminhe)\s+(?:a|ao|para|pra|pro)\s+(?:(?:um|uma|o|a)\s+)?(?:assistente(?!\s+virtual)|colega|alguem|recepcao|recep?cionista|secretaria|equipe|pessoa)\b/,
]

/** "Não (é preciso | quero mesmo) falar com…": a negação antes ou depois desfaz (o modelo trata). */
const NEGADO =
  /\b(?:nao|nem)\s+(?:e\s+)?(?:(?:quero|queria|preciso|precisa|desejo|necessito)\s+(?:(?:mesmo|de)\s+)*)?(?:me\s+)?$/
const RECUSADO_DEPOIS = /^[^.!?,]{0,25}?\bnao\s+(?:e\s+)?(?:preciso|precisa|quero)\s*(?=[.!?,]|$)/

const pede = (texto: string): boolean =>
  HUMAN_HANDOFF_PATTERNS.some((re) =>
    [...texto.matchAll(new RegExp(re.source, 'g'))].some(
      (m) =>
        !NEGADO.test(texto.slice(0, m.index).slice(-30)) &&
        !RECUSADO_DEPOIS.test(texto.slice(m.index + m[0].length)),
    ),
  )

/** True se a mensagem do lead é um pedido explícito de atendimento humano (determinístico). */
export function detectHumanHandoffRequest(message: string): boolean {
  if (message.trim() === '') return false
  return pede(normalize(message))
}

// A guarda contra o menu do robô do outro lado (issue 3106 do Deskcomm). A janela da saudação
// automática só existe com disparo de campanha (2.20). Ela erra para o lado de passar.

/** Começo de um ITEM de menu: quebra de linha, ou " / ", " | ", " • " do menu de uma linha só. */
const SEPARADOR_DE_ITEM = /\n|\s[/|•]\s/
const OPCAO_NUMERADA =
  /(?:^|\n|\s[/|•]\s)\s*\*{0,2}\d{1,2}\s*[-–—.)\]]|\*\d{1,2}\*|\d\ufe0f?\u20e3/g
const ITEM_NUMERADO = /^\s*\*{0,2}\d{1,2}\s*[-–—.)\]]|\*\d{1,2}\*|\d\ufe0f?\u20e3/

const INSTRUCOES_DE_MENU: readonly RegExp[] = [
  /\bdigite\s+(?:o\s+|a\s+)?(?:numero|opcao|palavra)\b/,
  /\b(?:responda|responde|escolha|escolhe|selecione|seleciona|aperte|toque)\s+(?:com\s+)?(?:o\s+|a\s+|um\s+|uma\s+)?(?:numero|opcao|palavra)\b/,
  /\bopcao\s+desejada\b/,
  /\bmenu\s+(?:de\s+opcoes|abaixo|acima|principal)\b/,
  /\b(?:as|nas)\s+opcoes\s+(?:abaixo|acima|ao\s+lado)\b/,
]

/** Só AUTODECLARAÇÃO: quem reclama do nosso robô é gente e tem de passar. */
const MARCAS_DE_ROBO: readonly RegExp[] = [
  /(?<!\bnao\s+)\bsou\s+(?:o|a|um|uma)\s+(?:assistente\s+(?:virtual|digital)|robo|bot)\b/,
  /\best[ae]\s+(?:e\s+uma\s+(?:mensagem|resposta)\s+automatica|(?:mensagem|resposta)\s+e\s+automatica)\b/,
]

function ehMenuDeOpcoesNumeradas(normalizada: string): boolean {
  if (INSTRUCOES_DE_MENU.some((re) => re.test(normalizada))) return true
  const opcoes = normalizada.match(OPCAO_NUMERADA)
  return opcoes !== null && new Set(opcoes.map((o) => o.replace(/\D/gu, ''))).size >= 2
}

/** O pedido casado é uma OPÇÃO do menu? (ser menu não basta: há quem numere as próprias dúvidas) */
export function pedidoEhOpcaoDoMenu(mensagem: string): boolean {
  const normalizada = normalize(mensagem)
  if (!ehMenuDeOpcoesNumeradas(normalizada)) return false
  const numerados = normalizada.split(SEPARADOR_DE_ITEM).filter((item) => ITEM_NUMERADO.test(item))
  if (numerados.some(pede)) return true
  return numerados.length > 0 && INSTRUCOES_DE_MENU.some((re) => re.test(normalizada))
}

export function ehMensagemDeRobo(mensagem: string): boolean {
  const normalizada = normalize(mensagem)
  return MARCAS_DE_ROBO.some((re) => re.test(normalizada))
}

export function ehRespostaDeRobo(mensagem: string): boolean {
  if (mensagem.trim() === '') return false
  return pedidoEhOpcaoDoMenu(mensagem) || ehMensagemDeRobo(mensagem)
}
