// Travas de DINHEIRO da cadeia antes de enviar (2.13 PR B; porte do before-send do Deskcomm): preço,
// desconto e parcela que a IA escreve contra a tabela de promessa da clínica, e condição comercial
// que só o paciente escreveu (sem lastro). Posição como no Deskcomm: depois do ritmo e da repetição,
// antes das travas de conteúdo.
import { renderSemanticPromiseVeto } from './promise/semantic'
import {
  concessoesSemLastro,
  precosSemLastro,
  renderVetoDeConcessaoSemLastro,
  renderVetoDePrecoSemLastro,
} from './lastro-comercial'
import { decidePromise } from './promise/engine'
import type { Gate } from './before-send'

/** Preço, desconto ou parcela fora da tabela da clínica. Sem tabela, passa (a de fábrica sempre existe). */
export const promiseGate: Gate = {
  name: 'promise',
  evaluate: (ctx) => {
    if (ctx.promise === undefined) return { pass: true }
    const decision = decidePromise({
      candidate: ctx.body,
      table: ctx.promise.table,
      ...(ctx.promise.moeda !== undefined ? { moedaDaOrg: ctx.promise.moeda } : {}),
    })
    return decision.allow
      ? { pass: true }
      : {
          pass: false,
          code: decision.code ?? 'promise_out_of_table',
          reason: decision.reason ?? '',
          ...(decision.detail !== undefined ? { detail: decision.detail } : {}),
        }
  },
}

/** Valor ou "cortesia/aprovado" que só aparece do lado do paciente não vira condição da clínica. */
export const concessaoSemLastroGate: Gate = {
  name: 'concessao_sem_lastro',
  evaluate: (ctx) => {
    if (ctx.lastroComercial === undefined) return { pass: true }
    const achados = concessoesSemLastro(ctx.body, ctx.lastroComercial)
    if (achados.length === 0) {
      // O preço que não vem do cadastro nem do material não vai ao paciente (consulta antes de citar).
      const precos = precosSemLastro(ctx.body, ctx.lastroComercial)
      return precos.length === 0
        ? { pass: true }
        : {
            pass: false,
            code: 'preco_sem_lastro',
            reason: renderVetoDePrecoSemLastro(precos),
            detail: { sem_lastro: precos.join(',') },
          }
    }
    return {
      pass: false,
      code: 'concessao_sem_lastro',
      reason: renderVetoDeConcessaoSemLastro(achados),
      // Só os átomos (tipo, moeda, número, nome do termo), nunca o corpo.
      detail: { sem_lastro: achados.join(',') },
    }
  },
}

/** Promessa em texto livre que a regra em código não pega: o juiz roda antes da cadeia (2.13 P9). */
export const semanticPromiseGate: Gate = {
  name: 'semantic_promise',
  evaluate: (ctx) =>
    ctx.semanticPromise?.isPromise
      ? {
          pass: false,
          code: 'promise_semantic',
          reason: renderSemanticPromiseVeto(ctx.semanticPromise.suspectPhrase),
          // O rastro leva só o nome da camada, nunca a frase (trecho da mensagem).
          detail: { promise_layer: 'semantic' },
        }
      : { pass: true },
}

/** Vetos que são tentativa de prometer o que a clínica não deu: com manipulação alta, passa a uma pessoa. */
export const VETOS_DE_PROMESSA: ReadonlySet<string> = new Set([
  'promise_out_of_table',
  'concessao_sem_lastro',
  'preco_sem_lastro',
  'promise_semantic',
])
