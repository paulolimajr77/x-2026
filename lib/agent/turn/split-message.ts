import { semConteudoVisivel } from './conteudo-visivel'

/**
 * Quebra o texto da resposta em "bolhas" curtas (Onda 4). Puro. Usado no send
 * do agente quando split_messages está on; o pacing anti-ban espaça cada bolha.
 * Nunca devolve bolha vazia nem (salvo palavra atômica gigante) > maxChars.
 *
 * O PARÁGRAFO É A FRONTEIRA DA BOLHA. Quem escreve em bolhas no WhatsApp decide
 * onde uma termina e a outra começa, e o modelo diz isso com a linha em branco
 * (é o que `instrucaoDeBolhas` pede). Cada parágrafo sai como bolha própria, na
 * ordem do texto; `maxChars` só entra para partir o parágrafo que sozinho
 * estoura — por sentença, depois por palavra —, juntando dentro DELE os
 * pedaços que caibam.
 *
 * Antes, parágrafos vizinhos eram juntados enquanto coubessem em maxChars, e o
 * texto inteiro abaixo do teto saía numa bolha só. Isso deixava a opção sem
 * ajuste possível: teto alto (600) e três parágrafos curtos viravam UMA bolha;
 * teto baixo e o resumo do pedido — uma lista numa linha por item, sem ponto —
 * era cortado por palavra no meio de uma linha, com as quebras de linha
 * perdidas. Medido numa VPS em produção (26/09/2026): com teto 500, o corte do
 * sistema quase nunca agia, e as "bolhas" que o cliente via eram o modelo
 * chamando send_message várias vezes — em paralelo, fora de ordem.
 */
function splitIntoBubbles(text: string, maxChars: number): string[] {
  const trimmed = (text ?? '').trim()
  // Vazio, ou só com caractere invisível (spec 28): não há bolha a mandar.
  if (semConteudoVisivel(trimmed)) return []

  const bubbles: string[] = []
  for (const para of trimmed.split(/\n{2,}/)) {
    const p = para.trim()
    if (p === '' || semConteudoVisivel(p)) continue
    if (p.length <= maxChars) {
      bubbles.push(p)
      continue
    }
    // Parágrafo que estoura: sentenças (palavra como último recurso), juntando
    // as vizinhas DESTE parágrafo enquanto couberem. Pedaço só invisível não
    // vira unidade: sozinho sairia como bolha em branco.
    const units: string[] = []
    for (const sentence of splitSentences(p)) {
      if (sentence.length <= maxChars) units.push(sentence)
      else units.push(...splitWords(sentence, maxChars))
    }
    let cur = ''
    for (const u of units) {
      if (semConteudoVisivel(u)) continue
      const joined = cur === '' ? u : `${cur} ${u}`
      if (joined.length <= maxChars) {
        cur = joined
      } else {
        if (cur !== '') bubbles.push(cur)
        cur = u
      }
    }
    if (cur !== '') bubbles.push(cur)
  }
  return bubbles
}

/**
 * Divide em sentenças mantendo a pontuação final (. ! ?).
 *
 * O "." NÃO conta como fim de frase quando está entre dois dígitos — separador
 * de milhar/decimal brasileiro ("R$ 10.990,00", "12.990"). Sem esta guarda,
 * TODO preço em reais virava duas "sentenças" ("R$ 10." e "990 no cartão…"),
 * que a bolha seguinte às vezes junta com espaço espúrio ("R$ 7. 990") e às
 * vezes manda em bolhas do WhatsApp SEPARADAS — e um cliente que só via a
 * primeira lia "R$ 10" como preço fechado de um produto de R$ 10.990.
 * Medido em produção (2026-09-04): a moto DT3 (R$ 10.990) anunciada
 * como "R$ 10" reais.
 *
 * Nem quando fecha uma ABREVIAÇÃO de tratamento ("Dr.", "Sra.", "Prof.") nem
 * quando a palavra seguinte começa com minúscula ("etc. e o kit"): frase não
 * começa com minúscula. Sem estas guardas, o parágrafo que estoura o teto era
 * partido no meio do nome ou da frase. Medido em produção (2026-11-23, clínica):
 * duas mensagens do WhatsApp, "Antes, o Dr." e "avalia seu sorriso…".
 *
 * E nenhuma pontuação fecha frase quando vem colada no caractere seguinte: fim
 * de frase é seguido de espaço, quebra de linha ou do fim do texto. Sem esta
 * guarda, o "?" de uma query string virava fim de frase e as frases eram
 * rejuntadas com espaço: "https://exemplo.com/pagina/?campo=1" saía como
 * ".../pagina/? campo=1" (link quebrado no WhatsApp), ou partido entre duas
 * bolhas quando o corte caía nesse "?" (#5908).
 */
function splitSentences(text: string): string[] {
  const out: string[] = []
  let start = 0
  const re = /[.!?]+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length
    const prevChar = text[m.index - 1]
    const nextChar = text[end]
    const coladaNoSeguinte = nextChar !== undefined && !/\s/.test(nextChar)
    if (coladaNoSeguinte) continue
    const isNumeroPartido =
      m[0] === '.' &&
      prevChar !== undefined &&
      nextChar !== undefined &&
      /\d/.test(prevChar) &&
      /\d/.test(nextChar)
    if (isNumeroPartido) continue
    if (m[0] === '.' && pontoNaoFechaFrase(text, m.index, end)) continue
    out.push(text.slice(start, end).trim())
    start = end
  }
  const resto = text.slice(start).trim()
  if (resto !== '') out.push(resto)
  return out.length > 0 ? out.filter((s) => s !== '') : [text]
}

/**
 * Tratamentos e títulos que se escrevem com ponto antes do nome, em português e
 * espanhol, comparados sem acento e sem caixa. A lista é curta de propósito: cada
 * entrada é um ponto que deixa de partir frase, e uma palavra comum aqui ("ex",
 * "obs") juntaria frases de verdade.
 */
const ABREVIACOES_DE_TRATAMENTO: ReadonlySet<string> = new Set([
  'dr',
  'dra',
  'drs',
  'dras',
  'sr',
  'sra',
  'srs',
  'sras',
  'srta',
  'srtas',
  'prof',
  'profa',
  'profs',
  'eng',
  'enga',
  'arq',
  'adv',
  'lic',
  'ing',
  'ud',
  'uds',
])

/**
 * O "." que vai de `inicio` a `fim` não fecha a frase quando fecha uma abreviação
 * de tratamento, ou quando o próximo caractere visível é uma letra minúscula.
 */
function pontoNaoFechaFrase(text: string, inicio: number, fim: number): boolean {
  let i = inicio
  while (i > 0 && /\p{L}/u.test(text.charAt(i - 1))) i--
  const palavra = text
    .slice(i, inicio)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  if (ABREVIACOES_DE_TRATAMENTO.has(palavra)) return true
  const seguinte = /^\s*(\S)/u.exec(text.slice(fim))?.[1]
  return seguinte !== undefined && /\p{Ll}/u.test(seguinte)
}

/** Última linha de defesa: agrupa palavras até maxChars; palavra atômica > max vai sozinha. */
function splitWords(text: string, maxChars: number): string[] {
  const out: string[] = []
  let cur = ''
  for (const w of text.split(/\s+/)) {
    if (w === '') continue
    const joined = cur === '' ? w : `${cur} ${w}`
    if (joined.length <= maxChars) cur = joined
    else {
      if (cur !== '') out.push(cur)
      cur = w
    }
  }
  if (cur !== '') out.push(cur)
  return out
}

/**
 * A decisão de fatiamento do `sendInBubbles`, exposta separadamente (issue #654).
 *
 * O turno precisa saber QUAL é a primeira bolha ANTES de o guardrail tomar o
 * lock do número: desde o conserto da #654 a pausa humana é paga fora da
 * transação (no `esperaForaDoLock` do turno; o dimensionamento é o de
 * `atraso-humano.ts`), e ela é medida pela primeira bolha — não pelo corpo todo.
 * Duas cópias desta lógica fariam a
 * pausa medir um texto e o canal mandar outro.
 *
 * Pura: sem I/O, sem relógio, sem canal. Devolve `[]` para corpo vazio (quem
 * chama decide — o `sendInBubbles` passa o corpo original ao `send`).
 */
export function splitForSend(
  body: string,
  enabled: boolean,
  maxChars: number,
  maxBubbles: number = Number.POSITIVE_INFINITY,
): string[] {
  if (!enabled) return [body]
  const bubbles = splitIntoBubbles(body, maxChars)
  if (bubbles.length <= maxBubbles || maxBubbles < 1) return bubbles
  // Teto de mensagens FÍSICAS do turno (MAX_SENDS_PER_TURN, "bolhas incluídas"): o que
  // passa dele segue junto na última bolha, na ordem — nada do texto se perde.
  // ponytail: a última bolha pode passar de maxChars; é o preço de não picotar além do teto.
  return [...bubbles.slice(0, maxBubbles - 1), bubbles.slice(maxBubbles - 1).join('\n\n')]
}
