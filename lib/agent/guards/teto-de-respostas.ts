/**
 * Teto de respostas automáticas por conversa numa janela (#4590). PARTE PURA.
 *
 * Porte do Deskcomm (`lib/agent-engine/agent/teto-de-respostas.ts`), só o gate puro. Aqui os
 * números vêm de `reply_cap_*` da versão do agente (`gate-context.ts`), não de
 * `organizations.settings.anti_ban`; a contagem, a pausa e o aviso estão em `tools.ts`.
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
        // O aviso à equipe e a pausa são feitos pelo turno (`tools.ts`); a passagem não é decisão deste veto.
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
