// As camadas de revisão do turno (2.13 P9): o que roda com modelo, FORA da cadeia síncrona. Falha
// de leitura, de busca ou de modelo nunca derruba o atendimento; as travas em código seguem valendo.
import { camadaLigada, type CamadasDaOrg } from '@/lib/agent/guards/camadas-da-org'
import {
  classifyJailbreak,
  JAILBREAK_ESCALATION_LEVEL,
} from '@/lib/agent/guards/jailbreak/classifier'
import { montarContextoDaRevisao } from '@/lib/agent/guards/promise/contexto-da-revisao'
import { criarEvidenciasComerciaisDoTurno } from '@/lib/agent/guards/promise/evidencias-comerciais'
import { criarRecuperadorDeEvidencias } from '@/lib/agent/guards/promise/recuperar-evidencias'
import { classifyPromise, type ClassifierCall } from '@/lib/agent/guards/promise/semantic'
import type { AiPoint } from '@/lib/ai/points'
import type { AgentCandidate, Citation, TurnDeps } from './contract'
import { knowledgeOf, sourcesOf } from './knowledge'

type Turno = {
  deps: TurnDeps
  jobId: number
  organizationId: string
  agent: AgentCandidate
  conversationId?: string
}

/** O classificador pelo medidor de IA da clínica; `null` = não respondeu. */
function auxiliar(turno: Turno, { point }: { point: AiPoint }): ClassifierCall {
  return async (pedido) => {
    const result = await turno.deps.callModel({
      organizationId: turno.organizationId,
      point,
      purpose: 'classify',
      system: pedido.system ?? '',
      messages: [{ role: 'user', content: pedido.content }],
      refs: { agentId: turno.agent.agentId, conversationId: turno.conversationId },
    })
    return result.ok ? result.text : null
  }
}

/** Camadas da clínica, lidas uma vez por turno. */
export function lerCamadas(deps: TurnDeps, jobId: number): () => Promise<CamadasDaOrg> {
  let lidas: Promise<CamadasDaOrg> | undefined
  return () =>
    (lidas ??= deps.guardrailLayers(jobId).catch(() => {
      console.warn('camadas de segurança não lidas: vale o padrão', { jobId })
      return {}
    }))
}

const TETO_DO_DETECTOR = 12_000

/** A mensagem do paciente tenta manipular o assistente? Só "alto" conta. */
export async function manipulacaoAlta(
  turno: Turno,
  camadas: CamadasDaOrg,
  mensagem: string,
): Promise<boolean> {
  if (!mensagem.trim() || !camadaLigada(camadas, 'jailbreak')) return false
  // Grande demais para o detector: não se corta o começo, conta como suspeito (só pesa junto de
  // uma promessa vetada).
  if (mensagem.length > TETO_DO_DETECTOR) return true
  const veredito = await classifyJailbreak(auxiliar(turno, { point: 'jailbreak_detect' }), mensagem)
  return veredito.level === JAILBREAK_ESCALATION_LEVEL
}

/** Evidências do turno e o juiz da mensagem que a IA quer enviar. */
export function criarRevisaoDaResposta(turno: Turno, citations: readonly Citation[]) {
  const evidencias = criarEvidenciasComerciaisDoTurno()
  const recuperados: Citation[] = []
  const sources = sourcesOf(knowledgeOf(turno.agent))
  const recuperar = criarRecuperadorDeEvidencias({
    buscar: (consulta) => turno.deps.knowledgeEvidence(turno.jobId, sources, consulta),
    registrar: (achados) => void recuperados.push(...achados),
    warn: (message) => console.warn(message, { jobId: turno.jobId }),
  })
  const materiais = knowledgeOf(turno.agent).scope !== 'off'

  return {
    registrarConsulta: evidencias.registrarConsulta,
    /**
     * Trechos que provam preço e condição: os consultados e os achados para a candidata. Como no
     * Deskcomm, a busca complementar vale também para a trava em código: é texto da própria clínica,
     * dentro do escopo de materiais do agente.
     */
    textos: () => [...citations, ...recuperados].map((c) => c.text),
    async julgar(input: {
      candidata: string
      camadas: CamadasDaOrg
      historico: readonly { direction: 'in' | 'out'; text: string }[]
      agora: Date
      fuso: string
    }) {
      if (materiais) await recuperar(input.candidata)
      if (!camadaLigada(input.camadas, 'promessa_semantica')) return null
      evidencias.registrarConhecimento([...citations, ...recuperados])
      return classifyPromise(auxiliar(turno, { point: 'promise_semantic' }), {
        candidate: input.candidata,
        commercialEvidence: evidencias.ler(input.candidata),
        conversationContext: montarContextoDaRevisao(
          input.historico.map((h) => ({
            direction: h.direction === 'in' ? 'inbound' : 'outbound',
            body: h.text,
          })),
          null,
          input.agora.toISOString(),
          input.fuso,
        ),
      })
    },
  }
}
