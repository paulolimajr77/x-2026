/**
 * INTERLOCUTOR AUTOMÁTICO: o outro lado é atendimento automático (#4590, item 2). PARTE PURA.
 *
 * Porte do Deskcomm (`lib/agent-engine/agent/interlocutor-automatico.ts`), só a régua que
 * decide sem banco: normaliza, reconhece menu numerado, mede repetição, molde e cadência
 * sobre a amostra recebida e, por fim, o gate. A leitura da amostra (`messages`, sob o lock
 * do número), o aviso na Central e o silêncio da conversa ficam para o runner da cadeia
 * (PR B da 2.13).
 *
 * Três pistas e duas famílias estruturais. `cadencia` e `molde_da_ia` somam pistas mas não
 * completam a exigência de duas famílias: o relógio não separa robô de pessoa, e o molde
 * da nossa própria resposta não diz nada sobre quem está do outro lado.
 */

/** Código do veto — rótulo fechado: vai ao modelo, ao log e a `before_send_traces`. */
export const CODIGO_DO_INTERLOCUTOR_AUTOMATICO = 'interlocutor_automatico'

/** Pistas mínimas para agir: um menu sozinho está a um passo de ser loja. */
export const MINIMO_DE_PISTAS = 3

/** Famílias distintas mínimas: nenhuma família sozinha afirma "é um robô". */
export const MINIMO_DE_FAMILIAS = 2

/** Abaixo disto o texto é curto demais para "repetir" significar algo ("ok", "sim"). */
export const MINIMO_PARA_REPETICAO = 12
/**
 * Quantas vezes o MESMO texto precisa aparecer para contar como repetição.
 *
 * Três, não duas: uma duplicata pode ser reenvio de webhook, retry de rede ou
 * a mesma mensagem entregue duas vezes — e um turno de teste que reusa a mesma
 * fixture também produz exatamente duas. É a TERCEIRA que não se explica por
 * acidente. Este é o mínimo que evita o falso positivo mais barato de todos, e
 * o resto da régua (2 famílias) continua valendo.
 */
export const MINIMO_DE_REPETICOES = 3

/** Abaixo disto o texto é curto demais para ter MOLDE (3+ saudações não são template). */
export const MINIMO_PARA_MOLDE = 24

/** Grupo de molde: quantas mensagens com o mesmo começo e tamanho já são template. */
export const MINIMO_DO_GRUPO_DE_MOLDE = 3

/**
 * Itens numerados mínimos para uma lista ser MENU.
 *
 * Três, não dois: "1 - camiseta preta P / 2 - bermuda jeans M" é um PEDIDO de
 * cliente numa linha só, e é o falso positivo que o #1044 mediu. Menu de URA se
 * numera a partir de 3 porque precisa cobrir as opções (consultar, pagar, falar
 * com atendente) — e o caso do incidente tem três. Um menu de dois itens deixou
 * de contar sozinho, mas ainda é pego por `repeticao`, `molde` ou `cadencia`.
 */
export const MINIMO_DE_ITENS_DO_MENU = 3

/**
 * Verbo de ESCOLHA de menu: o número é o OBJETO do verbo ("digite 1").
 *
 * "envie/informe" saíram daqui por serem verbos de PEDIDO comuns ("me envie 2
 * orçamentos"): o número deles quantifica uma coisa, não escolhe uma opção.
 */
const VERBO_DE_MENU = /(?:digite|tecle|selecione|escolha|responda)\b/

/** Conectores que podem vir depois do número de uma opção ("digite 1 para falar"). */
const CONECTOR_DE_OPCAO = /^(?:para|pra|pro|e|ou|que|ao|aos|se|no|na|hoje|agora)\b/

/** Intervalo máximo entre a mensagem da IA e a resposta do contato para a cadência contar. */
export const JANELA_DE_CADENCIA_MS = 30_000

/**
 * Rodadas (mensagens da IA respondidas) que já são cadência de robô.
 *
 * Rodadas DISTINTAS, não mensagens: uma pessoa que responde "oi" / "tudo bem?" /
 * "queria um orçamento" depois de um único "em que posso ajudar?" mandou três
 * mensagens, mas respondeu a UM estímulo — é rajada, e rajada é gente digitando.
 * O robô responde três estímulos, um atrás do outro, cada um em segundos.
 */
export const MINIMO_DE_CADENCIA = 3

/** Respostas da IA com o mesmo molde que já retratam o pingue-pongue. */
export const MINIMO_DO_MOLDE_DA_IA = 3

/** Tamanho máximo da diferença de comprimento dentro de um mesmo molde. */
const TOLERANCIA_DE_TAMANHO_NO_MOLDE = 0.35

export type FamiliaDePista = 'menu' | 'repeticao' | 'molde' | 'cadencia' | 'molde_da_ia'

/** Uma linha da amostra — só o que a régua lê. */
export interface MensagemDaAmostra {
  direction: 'inbound' | 'outbound'
  body: string | null
  sentAt: Date
  sentVia: string | null
}

/** O que o gate enxerga — ver `ContextoDoInterlocutor`. */
export interface QuadroDoInterlocutor {
  /** `true` = a leitura falhou; o gate passa com `skipped: 'nao_conferido'`. */
  naoConferido: boolean
  pistas: number
  familias: readonly FamiliaDePista[]
  /** Quantas mensagens recebidas entraram na amostra (leitura humana do veredito). */
  recebidas: number
}

/**
 * Normaliza para comparar: minúsculas, sem acento, espaço colapsado.
 *
 * Sem acento de propósito: o mesmo menu chega com "Opção" e "opcao" conforme o
 * canal, e duas grafias da MESMA mensagem não podem escapar da repetição.
 */
export function normalizarMensagem(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Menu numerado — os dois formatos que o relato cita.
 *
 *  - lista numerada de verdade: TRÊS itens ou mais, cada um numa linha
 *    (`1 - vendas`, `2) suporte`, `3. financeiro`). Duas linhas não bastam: um
 *    pedido de cliente ("1 - camiseta preta P / 2 - bermuda jeans M") tem a
 *    mesma forma, e foi o falso positivo medido no #1044;
 *  - instrução de ESCOLHA: "digite 1", "responda com 2", "escolha 1 para falar
 *    com o atendimento". O número tem de ser a OPÇÃO escolhida — quando vem um
 *    substantivo logo depois, o número é QUANTIDADE de um pedido ("me envie 2
 *    orçamentos", "me informe o valor de 10 unidades") e não casa.
 *
 * "1 - vendas" sozinho NÃO casa: o padrão exige a lista inteira. É o corte que
 * impede a loja legítima de ser marcada pelo primeiro menu.
 */
export function ehMenuNumerado(texto: string): boolean {
  const t = normalizarMensagem(texto)
  if (t.length === 0) return false
  const linhas = texto
    .split('\n')
    .map((l) => normalizarMensagem(l))
    .filter((l) => l.length > 0)
  const numeros = new Set<string>()
  for (const l of linhas) {
    const item = /^(\d{1,2})\s*[-–).:]\s*\S/.exec(l)
    if (item?.[1] !== undefined) numeros.add(item[1])
  }
  if (numeros.size >= MINIMO_DE_ITENS_DO_MENU) return true
  return instrucaoDeEscolha(t)
}

/** Instrução de escolha: verbo de menu + número como OPÇÃO, não como quantidade. */
function instrucaoDeEscolha(t: string): boolean {
  // Cada verbo de menu, e o primeiro número que vem até 20 caracteres depois.
  const re = new RegExp(`(?:${VERBO_DE_MENU.source})[^.!?\\n]{0,20}?\\b(\\d{1,2})\\b`, 'g')
  for (const achado of t.matchAll(re)) {
    const fimDoNumero = (achado.index ?? 0) + achado[0].length
    const depois = t.slice(fimDoNumero).trimStart()
    // O número é a opção quando encerra a instrução, ou é seguido de pontuação
    // ou de um conector de opção ("digite 1 para falar", "responda com 2, por
    // favor"). "me envie 2 orçamentos" cai fora aqui: depois do 2 vem um
    // substantivo, que é a QUANTIDADE pedida.
    if (depois === '' || /^[.!?,;:)]/.test(depois) || CONECTOR_DE_OPCAO.test(depois)) return true
  }
  return false
}

/** As `n` primeiras palavras da mensagem normalizada. */
function primeirasPalavras(texto: string, n: number): string {
  return normalizarMensagem(texto).split(' ').slice(0, n).join(' ')
}

/**
 * Duas mensagens no MESMO molde: começam igual (4 primeiras palavras) e têm
 * tamanho parecido.
 *
 * O tamanho entra porque menu de banco varia só no número/valor: começo igual
 * com tamanho muito diferente é texto humano sobre o mesmo assunto, não template.
 */
export function mesmoMolde(a: string, b: string): boolean {
  const na = normalizarMensagem(a)
  const nb = normalizarMensagem(b)
  if (Math.min(na.length, nb.length) < MINIMO_PARA_MOLDE) return false
  if (primeirasPalavras(na, 4) !== primeirasPalavras(nb, 4)) return false
  const maior = Math.max(na.length, nb.length)
  return Math.abs(na.length - nb.length) / maior <= TOLERANCIA_DE_TAMANHO_NO_MOLDE
}

/**
 * A régua, PURA. Recebe a amostra em ordem cronológica e devolve as pistas.
 *
 * Conta cada mensagem recebida suspeita UMA vez, e soma 1 se as respostas da IA
 * também estão no mesmo molde. `dispara` exige as duas condições do cabeçalho —
 * `pistas >= MINIMO_DE_PISTAS` E `familias >= MINIMO_DE_FAMILIAS`.
 */
export function avaliarInterlocutor(mensagens: readonly MensagemDaAmostra[]): {
  pistas: number
  familias: FamiliaDePista[]
} {
  const recebidas = mensagens.filter(
    (m) => m.direction === 'inbound' && m.body !== null && normalizarMensagem(m.body).length > 0,
  )
  const familias = new Set<FamiliaDePista>()
  const suspeitas = new Set<number>()

  // ── repetição: quantas vezes o MESMO texto normalizado aparece ──────────────
  const porTexto = new Map<string, number[]>()
  recebidas.forEach((m, i) => {
    const t = normalizarMensagem(m.body ?? '')
    if (t.length < MINIMO_PARA_REPETICAO) return
    const lista = porTexto.get(t) ?? []
    lista.push(i)
    porTexto.set(t, lista)
  })
  for (const indices of porTexto.values()) {
    if (indices.length >= MINIMO_DE_REPETICOES) {
      familias.add('repeticao')
      indices.forEach((i) => suspeitas.add(i))
    }
  }

  // ── molde: grupos de 3+ mensagens com o mesmo começo e tamanho parecido ─────
  const grupos: number[][] = []
  const jaAgrupadas = new Set<number>()
  recebidas.forEach((m, i) => {
    if (jaAgrupadas.has(i) || (m.body ?? '').length === 0) return
    const grupo = [i]
    recebidas.forEach((outra, j) => {
      if (j <= i || jaAgrupadas.has(j)) return
      // Cópia idêntica é `repeticao`, não `molde`: agrupar as duas coisas faria
      // as MESMAS três mensagens somarem duas famílias e derrubar o "2 famílias".
      if (normalizarMensagem(m.body ?? '') === normalizarMensagem(outra.body ?? '')) return
      if (mesmoMolde(m.body ?? '', outra.body ?? '')) grupo.push(j)
    })
    if (grupo.length >= MINIMO_DO_GRUPO_DE_MOLDE) {
      grupo.forEach((k) => jaAgrupadas.add(k))
      grupos.push(grupo)
    }
  })
  for (const grupo of grupos) {
    familias.add('molde')
    grupo.forEach((i) => suspeitas.add(i))
  }

  // ── menu numerado ──────────────────────────────────────────────────────────
  recebidas.forEach((m, i) => {
    if (ehMenuNumerado(m.body ?? '')) {
      familias.add('menu')
      suspeitas.add(i)
    }
  })

  // ── cadência: o contato responde À IA em ≤30 s, em 3+ rodadas distintas ────
  //
  // Mede o TEMPO DE RESPOSTA do contato à mensagem da IA (#4590 / #1044), não o
  // intervalo entre duas recebidas: rajada é gente digitando, e a versão
  // anterior silenciava o cliente por isso. Cada rodada é uma mensagem da IA;
  // três mensagens atrás do MESMO estímulo são uma rodada só.
  const respostasRapidasPorRodada = new Map<number, number[]>()
  let rodadaDaIa: { numero: number; em: number } | null = null
  let proximaRodada = 0
  let indiceNaAmostra = -1
  for (const m of mensagens) {
    const ehRecebida = m.direction === 'inbound' && normalizarMensagem(m.body ?? '').length > 0
    if (ehRecebida) indiceNaAmostra += 1
    if (m.direction === 'outbound') {
      // Só a IA é estímulo: é o pingue-pongue do incidente, e resposta rápida a
      // uma pessoa da equipe não é sinal de robô.
      if (m.sentVia === 'ai' && normalizarMensagem(m.body ?? '').length > 0) {
        proximaRodada += 1
        rodadaDaIa = { numero: proximaRodada, em: m.sentAt.getTime() }
      }
      continue
    }
    if (rodadaDaIa === null || !ehRecebida) continue
    const intervalo = m.sentAt.getTime() - rodadaDaIa.em
    if (intervalo < 0 || intervalo > JANELA_DE_CADENCIA_MS) continue
    const lista = respostasRapidasPorRodada.get(rodadaDaIa.numero) ?? []
    lista.push(indiceNaAmostra)
    respostasRapidasPorRodada.set(rodadaDaIa.numero, lista)
  }
  if (respostasRapidasPorRodada.size >= MINIMO_DE_CADENCIA) {
    familias.add('cadencia')
    for (const indices of respostasRapidasPorRodada.values()) {
      indices.forEach((i) => suspeitas.add(i))
    }
  }

  let pistas = suspeitas.size

  // ── molde da IA: o pingue-pongue já instalado ──────────────────────────────
  const respostasDaIa = mensagens.filter(
    (m) => m.direction === 'outbound' && m.sentVia === 'ai' && (m.body ?? '').length > 0,
  )
  const gruposDaIa: number[][] = []
  const iaAgrupada = new Set<number>()
  respostasDaIa.forEach((m, i) => {
    if (iaAgrupada.has(i)) return
    const grupo = [i]
    respostasDaIa.forEach((outra, j) => {
      if (j <= i || iaAgrupada.has(j)) return
      if (mesmoMolde(m.body ?? '', outra.body ?? '')) grupo.push(j)
    })
    if (grupo.length >= MINIMO_DO_MOLDE_DA_IA) {
      grupo.forEach((k) => iaAgrupada.add(k))
      gruposDaIa.push(grupo)
    }
  })
  if (gruposDaIa.length > 0) {
    familias.add('molde_da_ia')
    pistas += 1
  }

  return { pistas, familias: [...familias] }
}

/** O veredito de disparo — uma função só, para gate e teste não divergirem. */
export function interlocutorEhAutomatico(quadro: {
  pistas: number
  familias: readonly FamiliaDePista[]
}): boolean {
  // `cadencia` soma pistas mas NÃO conta para as duas famílias: o relógio não
  // separa robô de pessoa (cliente engajado responde em 15-25 s, igual a uma
  // URA). `molde_da_ia` idem, por outro motivo: ele fala da NOSSA resposta, e
  // um agente com abertura fixa o produz em toda conversa — deixá-lo completar
  // a segunda família silenciava paciente humano (#4714). Quem tem de estar em
  // duas é a estrutura do texto do OUTRO lado — menu, repetição, molde. Assim
  // "cadência + um pedido em lista" e "abertura fixa + a mesma pergunta 3x"
  // não calam mais ninguém.
  const estruturais = quadro.familias.filter((f) => f !== 'cadencia' && f !== 'molde_da_ia')
  return quadro.pistas >= MINIMO_DE_PISTAS && estruturais.length >= MINIMO_DE_FAMILIAS
}
/** Veredito mínimo do gate; o runner da cadeia (PR B) liga ao tipo do `before-send` real. */
type VereditoDoGate =
  | { pass: true; skipped?: 'nao_conferido' }
  | {
      pass: false
      code: string
      reason: string
      detail: Record<string, number | string>
      nextAllowedAt?: Date
    }

/** O que o gate lê do contexto da cadeia: só o quadro da amostra. */
interface ContextoDoInterlocutor {
  interlocutorAutomatico?: QuadroDoInterlocutor
}

/**
 * O GATE. Puro/síncrono como os irmãos: a amostra chega pronta no contexto (lida
 * sob o lock do número). Três estados:
 *  - `ctx.interlocutorAutomatico` AUSENTE → não armado nesta tentativa (no-op);
 *  - `naoConferido`                      → armado, leitura falhou (`pass` + `nao_conferido`);
 *  - abaixo do limiar                    → `pass` (conversa humana normal);
 *  - no limiar                           → VETO `interlocutor_automatico`.
 */
export const interlocutorAutomaticoGate = {
  name: 'interlocutor_automatico',
  evaluate(ctx: ContextoDoInterlocutor): VereditoDoGate {
    const quadro = ctx.interlocutorAutomatico
    if (quadro === undefined) return { pass: true }
    if (quadro.naoConferido) return { pass: true, skipped: 'nao_conferido' }
    if (!interlocutorEhAutomatico(quadro)) return { pass: true }

    return {
      pass: false,
      code: CODIGO_DO_INTERLOCUTOR_AUTOMATICO,
      // Texto de GENTE e do MODELO: diz o que foi visto e o que fazer. Veto que
      // só nega faz o modelo reescrever a mesma resposta — e o outro lado
      // continua sendo um robô, então o veredito não mudaria.
      reason:
        'do outro lado parece um ATENDIMENTO AUTOMÁTICO: as mensagens recebidas têm menu ' +
        'numerado, repetição, o mesmo molde ou resposta em segundos a cada mensagem da IA. ' +
        'Não responda e não reescreva ' +
        'esta mensagem — a conversa foi marcada para uma pessoa conferir. Encerre o turno.',
      detail: {
        pistas: quadro.pistas,
        familias: quadro.familias.join(','),
        recebidas: quadro.recebidas,
      },
    }
  },
}
