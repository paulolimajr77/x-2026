// Pedido explícito de atendimento humano (porte do Deskcomm lib/agent-engine/agent/human-handoff.ts, só o detector).
/**
 * Normaliza para a detecção determinística: minúsculas + sem acento (NFD) — os padrões
 * abaixo são escritos sem acento, então "atendente"/"consultor" casam com/sem diacrítico.
 */
function normalize(text: string): string {
  return text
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
]

/** True se a mensagem do lead é um pedido explícito de atendimento humano (determinístico). */
export function detectHumanHandoffRequest(message: string): boolean {
  if (message.trim() === '') return false
  const normalized = normalize(message)
  return HUMAN_HANDOFF_PATTERNS.some((re) => re.test(normalized))
}
