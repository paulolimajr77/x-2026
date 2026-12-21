/**
 * Teto de respostas automáticas por conversa numa janela (#4590). PARTE PURA.
 *
 * Porte do Deskcomm (`lib/agent-engine/agent/teto-de-respostas.ts`), só o que decide sem
 * banco: os números (knobs), a leitura do `organizations.settings.anti_ban` e o gate.
 * A contagem no banco, o silêncio da conversa, o aviso na Central e a leitura sob o lock
 * do número ficam para o runner da cadeia (PR B da 2.13).
 *
 * O veto conta RESPOSTAS da IA na janela (outbound, `sent_via = 'ai'`, não falhadas) e
 * não substitui pacing, spinning ou stop: soma-se a eles. O texto do veto manda encerrar
 * o turno sem ferramenta: passar a conversa a uma pessoa é decisão humana, não deste veto.
 */

const MS_POR_MINUTO = 60_000

/** Código do veto — rótulo fechado: vai ao modelo, ao log e a `before_send_traces`. */
export const CODIGO_DO_TETO_DE_RESPOSTAS = 'teto_de_respostas'

/**
 * N padrão — mensagens da IA por conversa dentro da janela.
 *
 * A conta é de LINHAS de `messages`: cada bolha e cada foto de um turno contam
 * uma a uma (um turno com 3 bolhas vale 3). Com 10, um cliente de verdade numa
 * conversa animada (manda fotos, a IA responde em bolhas, confirma endereço,
 * manda o horário…) batia no teto. 20 ainda corta o pingue-pongue medido
 * (**216** em uma hora) com folga para o cliente. Quem tem um atendimento mais
 * conversado sobe o número no env.
 */
export const TETO_DE_RESPOSTAS_PADRAO = 20

/**
 * W padrão — largura da janela, em minutos (1 h).
 *
 * Casa com a janela em que o incidente foi medido (216 respostas em 1 hora) e
 * não precisa ser maior: o pingue-pongue é contínuo, e uma janela longa demais
 * seguraria conversa normal de um atendimento inteiro.
 */
export const JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO = 60

export interface TetoDeRespostasKnobs {
  /** N — quantas respostas automáticas cabem na janela, por conversa. */
  porConversa: number
  /** W — largura da janela, em minutos. */
  janelaMinutos: number
}

/** O que os gates enxergam — ver `ContextoDoTeto`. */
export interface RespostasDaConversa extends TetoDeRespostasKnobs {
  /**
   * Quantas respostas a IA já mandou nesta conversa dentro da janela.
   * `null` = a leitura falhou (o gate passa, com o motivo no trace).
   */
  naJanela: number | null
  /** Carimbo da resposta mais antiga AINDA dentro da janela — base do `nextAllowedAt`. */
  maisAntigaEm: Date | null
}

/**
 * Os knobs com os defaults deste arquivo. Número inválido (zero, negativo, NaN
 * vindo de um env digitado à mão) cai no padrão: um teto que aceita `0` viraria
 * "não responda nunca", e um `NaN` viraria "não compare nada" — os dois calariam
 * o atendimento por um erro de digitação.
 */
export function knobsDoTetoDeRespostas(
  parcial?: Partial<TetoDeRespostasKnobs> | null,
): TetoDeRespostasKnobs {
  const n = parcial?.porConversa
  const w = parcial?.janelaMinutos
  return {
    porConversa:
      typeof n === 'number' && Number.isFinite(n) && n >= 1
        ? Math.floor(n)
        : TETO_DE_RESPOSTAS_PADRAO,
    janelaMinutos:
      typeof w === 'number' && Number.isFinite(w) && w >= 1
        ? Math.floor(w)
        : JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
  }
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

/** O que o gate lê do contexto da cadeia: só a contagem do teto. */
interface ContextoDoTeto {
  tetoDeRespostas?: RespostasDaConversa
}

/**
 * O GATE. Puro/síncrono como os irmãos da cadeia: a contagem chega pronta no
 * contexto (lida sob o lock do número por `carregarRespostasDaConversa`).
 *
 * Três estados, e a diferença entre eles é o que a auditoria lê:
 *  - `ctx.tetoDeRespostas` AUSENTE   → não armado nesta tentativa (no-op, `pass`);
 *  - `naJanela === null`             → armado, leitura falhou (`pass` + `nao_conferido`);
 *  - `naJanela >= porConversa`       → VETO `teto_de_respostas`.
 */
export const tetoDeRespostasGate = {
  name: 'teto_de_respostas',
  evaluate(ctx: ContextoDoTeto): VereditoDoGate {
    const estado = ctx.tetoDeRespostas
    if (estado === undefined) return { pass: true }
    if (estado.naJanela === null) return { pass: true, skipped: 'nao_conferido' }
    if (estado.naJanela < estado.porConversa) return { pass: true }

    // O carimbo da mais antiga + a janela é quando a conta volta a caber. Sem ele
    // (min() nulo só aconteceria com contagem 0, impossível aqui) o veto sai sem
    // horário, e o chamador decide — melhor que inventar um instante.
    const nextAllowedAt =
      estado.maisAntigaEm === null
        ? undefined
        : new Date(estado.maisAntigaEm.getTime() + estado.janelaMinutos * MS_POR_MINUTO)

    return {
      pass: false,
      code: CODIGO_DO_TETO_DE_RESPOSTAS,
      // Texto de GENTE e do MODELO: diz o número, a janela e o que fazer. Um veto
      // que só nega faz o modelo reescrever a mesma frase — e o veredito não muda,
      // porque o problema é a contagem, não o texto.
      reason:
        `esta conversa já recebeu ${estado.naJanela} resposta(s) automática(s) em ` +
        `${estado.janelaMinutos} min (teto: ${estado.porConversa}). ` +
        'Não reescreva a mensagem — o limite é de quantidade, não de conteúdo. ' +
        // #5924 — o texto NÃO manda passar a conversa a uma pessoa: lendo "deixe a
        // conversa para uma pessoa", o modelo chamava request_human_handoff, que grava
        // 'infinity' (medido: 58 de 60 turnos em dois modelos; 0 de 60 sem a frase).
        // O aviso à equipe é do próprio teto (`avisarEquipeDoTetoDeRespostas`), e a
        // pausa, quando ligada, também; a passagem não é decisão deste veto.
        'Encerre o turno sem chamar nenhuma ferramenta: o sistema já avisa a equipe.',
      detail: {
        na_janela: estado.naJanela,
        teto: estado.porConversa,
        janela_minutos: estado.janelaMinutos,
      },
      ...(nextAllowedAt !== undefined ? { nextAllowedAt } : {}),
    }
  },
}

// ─── O TETO POR ORGANIZAÇÃO, E O SILÊNCIO QUE ELE DEIXA ─────────────────────
//
// Até aqui os dois números vinham do env da INSTALAÇÃO
// (`TETO_DE_RESPOSTAS_POR_CONVERSA` / `TETO_DE_RESPOSTAS_JANELA_MIN`), um valor
// para todo mundo que roda na mesma máquina. Numa instalação self-host com mais
// de uma empresa, isso obriga uma decisão de negócio (quanto é "conversa demais"
// no atendimento DELA) a ser tomada mexendo em arquivo de servidor e
// reiniciando o worker. A chave passa a morar em
// `organizations.settings.anti_ban.teto_de_respostas` — o mesmo jsonb que já
// guarda `crm`, `llm` e `voz`, sem coluna nova e sem migration: organização que
// nunca configurou lê `null` e cai no padrão conservador (20 em 60 min).
//
// O env NÃO morre: ele continua sendo o padrão da instalação e o piso de quem
// não configurou nada, que é o que mantém instalações existentes idênticas às de
// hoje.

/**
 * Silêncio padrão ao bater o teto, em minutos — a MESMA largura da janela, para
 * o pingue-pongue não voltar no minuto seguinte.
 *
 * O silêncio é LIMITADO e nunca `'infinity'`: é o `conversations.bot_silenced_until`
 * que o atendente liga e desliga na conversa (o mesmo que `pause-ai` grava), então
 * quem discorda da pausa devolve o atendimento à IA em um clique. `'infinity'` é
 * o silêncio do HANDOFF — durável por decisão humana —, e o teto não pode se
 * apropriar dele para uma decisão automática.
 *
 * `0` desliga o silêncio: o veto continua (a resposta não sai) e o aviso na
 * Central continua abrindo; o que não acontece é a pausa da conversa.
 */
export const SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO = 60

/** Teto de sanidade do silêncio: 24 h. Acima disso é `'infinity'` disfarçado. */
export const SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_MAXIMO = 1_440

/** O que a organização pode ajustar — o N, a janela e o silêncio. */
export interface TetoDeRespostasDaOrganizacao extends TetoDeRespostasKnobs {
  /** Minutos de silêncio ao bater o teto. `0` = não silencia (só veta e avisa). */
  silenciarMinutos: number
}

/** Objeto jsonb, ou `null` para qualquer outra coisa (jsonb é escrito à mão). */
function objetoJson(valor: unknown): Record<string, unknown> | null {
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) return null
  return valor as Record<string, unknown>
}

/** Número inteiro de um campo jsonb — `null` para ausência, texto, NaN. */
function numeroJson(valor: unknown): number | null {
  const n = typeof valor === 'number' ? valor : typeof valor === 'string' ? Number(valor) : NaN
  return Number.isFinite(n) ? Math.floor(n) : null
}

/**
 * Lê a subárvore `teto_de_respostas` do Anti-ban.
 *
 * Trata jsonb torto como AUSÊNCIA de cada campo, não do bloco inteiro: quem
 * gravou só `janela_minutos` mantém o N do padrão. Campo inválido nunca vira
 * teto — um `0` de digitação viraria "não responda nunca", e é justamente o
 * desfecho que este arquivo existe para não causar por acidente.
 */
export function lerTetoDoAntiBan(
  valor: unknown,
  base?: Partial<TetoDeRespostasKnobs> | null,
): TetoDeRespostasDaOrganizacao {
  const bruto = objetoJson(valor)
  const padrao = knobsDoTetoDeRespostas(base)
  const n = numeroJson(bruto?.por_conversa)
  const w = numeroJson(bruto?.janela_minutos)
  const s = numeroJson(bruto?.silenciar_minutos)
  const janelaMinutos = w !== null && w >= 1 ? w : padrao.janelaMinutos
  return {
    porConversa: n !== null && n >= 1 ? n : padrao.porConversa,
    janelaMinutos,
    // O silêncio padrão acompanha a JANELA da organização (a pausa não pode ser
    // maior que o período em que o pingue-pongue foi medido), limitado a 1 h.
    silenciarMinutos:
      s !== null && s >= 0
        ? Math.min(s, SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_MAXIMO)
        : Math.min(janelaMinutos, SILENCIO_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO),
  }
}
