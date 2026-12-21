/**
 * O QUE O VETO DA CADEIA `before_send` DISPARA. PARTE PURA (sem I/O).
 *
 * Porte do Deskcomm (`lib/agent-engine/agent/envio/aviso-do-veto.ts`, recorte 2 do #636).
 * A decisão (`avisosDoVeto`) e a ordem (`avisarEquipePeloVeto`) moram aqui. A entrega de
 * cada aviso é uma porta injetada (`Avisar`): quem a liga é o runner da cadeia (PR B), que
 * grava a linha na Central e pausa a conversa, nesta ordem: aviso antes do silêncio.
 *
 * Nada aqui muda o envio. Prévia e envio que saiu não pedem aviso nenhum.
 */
import { CODIGO_DO_INTERLOCUTOR_AUTOMATICO, type FamiliaDePista } from './interlocutor-automatico'
import { CODIGO_DO_TETO_DE_RESPOSTAS } from './teto-de-respostas'

/** Os avisos que um veto pode pedir. Um veto pede zero, um ou dois. */
export type AvisoDeVeto = 'teto_de_respostas' | 'interlocutor_automatico' | 'limite_da_rede'

/**
 * A DECISÃO, sem I/O: quais avisos este resultado da cadeia pede.
 *
 * `codigosDoLimiteDaRede` vem de fora de propósito: o módulo `limite-da-rede` do Deskcomm
 * não existe no Clinic-AI, e o provedor da 2.13 é WAHA. Quem chama passa a lista (pode
 * ser vazia).
 */
export function avisosDoVeto(entrada: {
  status: 'sent' | 'vetoed'
  codigo?: string | null
  isPreview: boolean
  codigosDoLimiteDaRede: readonly string[]
}): AvisoDeVeto[] {
  if (entrada.isPreview || entrada.status !== 'vetoed') return []
  const codigo = entrada.codigo ?? ''
  const avisos: AvisoDeVeto[] = []
  if (codigo === CODIGO_DO_TETO_DE_RESPOSTAS) avisos.push('teto_de_respostas')
  if (codigo === CODIGO_DO_INTERLOCUTOR_AUTOMATICO) avisos.push('interlocutor_automatico')
  if (entrada.codigosDoLimiteDaRede.includes(codigo)) avisos.push('limite_da_rede')
  return avisos
}

/** O que cada aviso precisa saber do veto. */
export interface DadosDoVeto {
  organizationId: string
  conversationId: string
  codigo: string
  mensagem: string
  teto: { porConversa: number; janelaMinutos: number; silenciarMinutos: number }
  pistas: number
  familias: readonly FamiliaDePista[]
}

/**
 * Entrega de UM aviso (porta injetada). Quem a implementa responde pelo efeito: no teto,
 * grava o aviso na Central e SÓ DEPOIS pausa a conversa; no interlocutor, idem.
 */
export type Avisar = (aviso: AvisoDeVeto, dados: DadosDoVeto) => Promise<void>

/** Registro mínimo: a falha de um aviso vai para o log, nunca some em silêncio. */
export interface LogDoVeto {
  warn(mensagem: string, dados: Record<string, unknown>): void
}

/**
 * Entrega os avisos que `avisosDoVeto` pediu, na ordem da lista. Nunca lança: um aviso que
 * falha é registrado e não derruba o turno nem impede o próximo aviso.
 */
export async function avisarEquipePeloVeto(
  entrada: DadosDoVeto & { avisos: readonly AvisoDeVeto[]; log: LogDoVeto },
  avisar: Avisar,
): Promise<void> {
  const { avisos, log, ...dados } = entrada
  for (const aviso of avisos) {
    try {
      await avisar(aviso, dados)
    } catch (err) {
      log.warn('aviso de veto não entregue (o turno segue)', {
        aviso,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
}
