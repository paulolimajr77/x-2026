// Travas de CONTEÚDO da cadeia antes de enviar (2.13 PR B; porte do before-send do Deskcomm): o que
// a IA escreve ao paciente. Posições e códigos como no Deskcomm; adaptado ao que o Clinic-AI tem
// hoje: sem ferramenta de agenda (2.11b), sem retorno agendado (2.20) e a passagem a uma pessoa
// como "caso aberto" (a promessa de humano se cumpre: o fim do turno abre a passagem, ver `tools.ts`).
import { citaDiaEHoraSemData, horasEmNumero } from './horario-sem-data'
import { afirmaConfirmacaoDeAgenda, anunciaVerificacaoDeAgenda } from './agenda-stall'
import { detectarAfirmacaoClinica, renderVetoDeAfirmacaoClinica } from './afirmacao-clinica'
import { renderVetoDeDadoDeSaude, detectHealthData } from './dado-de-saude'
import { avaliarHorarios, horaCitadaSemFonte } from './horario-da-agenda'
import { contemAssuntoComercialNaSaida } from './assunto-comercial'
import { detectarPromessaDeRetornoDoAssistente } from './retorno-do-assistente'
import { detectHumanPromise } from './human-promise'
import {
  detectarAfirmacaoDeRegistro,
  ESCRITAS_QUE_REGISTRAM_O_INTERESSE,
} from './registro-sem-efeito'
import { efeitoDasChamadas } from './efeito-das-escritas'
import { detectarVazamentoInterno, renderVetoDeVazamento } from './vazamento-interno'
import type { Gate } from './before-send'

/** Código do veto da promessa de retorno do próprio assistente (sem ferramenta que a cumpra). */
export const CODIGO_DA_PROMESSA_DE_RETORNO = 'followup_promise_without_followup'

/** Há promessa de passar a conversa a uma pessoa (ou de a equipe responder): o turno tem de passá-la. */
export function prometeuHumano(body: string): boolean {
  return detectHumanPromise(body.replace(OFERTA_CONDICIONAL, ''))
}

/**
 * "Se precisar, chamo uma pessoa" (a apresentação obrigatória) é oferta, não passagem feita. Sai só a
 * oferta: o resto da frase continua a contar e, na dúvida, é promessa.
 */
const OFERTA_CONDICIONAL =
  /(?<!\p{L})se (?:precisar|for preciso|for necess[áa]rio),? (?:eu )?chamo (?:uma pessoa|um colega|um elemento|algu[ée]m)(?: da (?:equipa|equipe))?(?!\p{L})/giu

/**
 * Promessa de retorno do PRÓPRIO assistente ("retomamos daqui a 2 h", "te retorno amanhã"). Quem
 * volta a falar seria o assistente, e o Clinic-AI ainda não agenda retorno (2.20): veto. A promessa
 * de humano ("a equipe vai te responder") passa: é o fim do turno que abre a passagem.
 */
export const casePromiseGate: Gate = {
  name: 'case_promise',
  evaluate: (ctx) => {
    const retorno =
      detectarPromessaDeRetornoDoAssistente(ctx.body) ||
      ctx.semanticPromise?.retornoSoDoAssistente === true
    if (prometeuHumano(ctx.body) || !retorno) {
      return { pass: true }
    }
    return {
      pass: false,
      code: CODIGO_DA_PROMESSA_DE_RETORNO,
      reason:
        'Você prometeu voltar a falar com o paciente, mas este agente não tem como marcar o ' +
        'retorno. Reformule a mensagem sem prometer voltar; se a conversa precisa de uma pessoa, ' +
        'diga que vai passar para a equipe e chame handoff_to_human.',
    }
  },
}

export const internalVocabularyGate: Gate = {
  name: 'internal_vocabulary',
  evaluate: (ctx) => {
    const achado = detectarVazamentoInterno(ctx.body, { linkDoCliente: true })
    if (!achado.achou) return { pass: true }
    return {
      pass: false,
      code: 'internal_vocabulary_leak',
      reason: renderVetoDeVazamento(achado.termos),
      detail: { leaked_count: achado.termos.length, leaked_kinds: achado.categorias.join(',') },
    }
  },
}

/** Sempre armada: toda organização é uma clínica e a lei 4 é fixa (diferente do Deskcomm, onde é opcional). */
export const clinicalClaimGate: Gate = {
  name: 'clinical_claim',
  evaluate: (ctx) => {
    const achado = detectarAfirmacaoClinica(ctx.body)
    if (!achado.achou) return { pass: true }
    return {
      pass: false,
      code: 'clinical_claim',
      reason: renderVetoDeAfirmacaoClinica(achado.categorias),
      detail: { clinical_kinds: achado.categorias.join(',') },
    }
  },
}

/** Código novo (o Deskcomm não tem): dado de saúde da pessoa na mensagem; logo depois da afirmação clínica. */
export const healthDataGate: Gate = {
  name: 'health_data',
  evaluate: (ctx) => {
    const achado = detectHealthData(ctx.body)
    if (!achado.found) return { pass: true }
    return {
      pass: false,
      code: 'health_data',
      reason: renderVetoDeDadoDeSaude(achado.terms),
      detail: { health_kinds: achado.terms.join(',') },
    }
  },
}

/** Valores e negociação são da equipe quando o nível do agente é o Contido (sem preços). */
export const commercialRestrictionGate: Gate = {
  name: 'commercial_restriction',
  evaluate: (ctx) => {
    if (ctx.commercialRestricted !== true || !contemAssuntoComercialNaSaida(ctx.body)) {
      return { pass: true }
    }
    return {
      pass: false,
      code: 'commercial_requires_human',
      reason:
        'Valores e negociação exigem atendimento humano neste agente; não envie esta resposta. ' +
        'Diga que a equipe passa os valores e chame handoff_to_human.',
      detail: { restricted_kind: 'commercial' },
    }
  },
}

/**
 * "Vou verificar a agenda" e "está confirmado" sem ferramenta de agenda: até a 2.11b o Clinic-AI não
 * consulta nem marca horário no turno, então as duas frases são promessa vazia, sempre.
 */
export const agendaStallGate: Gate = {
  name: 'agenda_stall',
  evaluate: (ctx) => {
    const temConsulta = (ctx.horariosDaAgenda?.doContato.length ?? 0) > 0
    const confirmou = afirmaConfirmacaoDeAgenda(ctx.body, temConsulta)
    if (!confirmou && !anunciaVerificacaoDeAgenda(ctx.body)) return { pass: true }
    if (!confirmou && ctx.horariosDaAgenda?.consulta) {
      return {
        pass: false,
        code: 'agenda_stall_sem_ferramenta',
        reason:
          'Você prometeu verificar a agenda em vez de verificar. Chame find_free_slots agora e responda ' +
          'com os horários que vierem; se a consulta falhar, diga que a equipe confirma os horários.',
      }
    }
    return {
      pass: false,
      code: 'agenda_stall_sem_ferramenta',
      reason: confirmou
        ? 'Você afirmou que um horário está confirmado/agendado, mas você não marca horário por ' +
          'aqui: nada foi gravado. Não diga que está confirmado; diga que a equipe confirma o ' +
          'horário e chame handoff_to_human.'
        : 'Você prometeu verificar/confirmar horário, mas você não consulta a agenda por aqui. Não ' +
          'repita a promessa: diga que a equipe confirma os horários e chame handoff_to_human.',
    }
  },
}

/**
 * Dia+hora que nenhuma agenda devolveu e "está agendada" sem marcação: sem ferramenta de agenda,
 * todo dia+hora é vetado (o horário de funcionamento não traz dia do mês e passa). A saída é a equipe.
 */
const semFonteComConsulta = () => ({
  pass: false as const,
  code: 'horario_sem_fonte',
  reason:
    'Você citou um dia ou uma hora que find_free_slots e my_appointments não devolveram neste turno: ' +
    'esse horário pode não existir. Chame find_free_slots, copie o `label` dos horários que vierem e ' +
    'escreva só esses. Sem horário na resposta, diga que a equipe confirma.',
})

export const horarioDaAgendaGate: Gate = {
  name: 'horario_da_agenda',
  evaluate: (ctx) => {
    const agenda = ctx.horariosDaAgenda
    const fuso = ctx.timezone ?? 'UTC'
    const corpo = horasEmNumero(ctx.body)
    const v = avaliarHorarios(corpo, ctx.now, {
      ativo: true,
      fuso,
      livres: agenda?.livres ?? [],
      doContato: agenda?.doContato ?? [],
      marcouNesteTurno: false,
      // 2 = a saída é sempre a equipe (não há ferramenta de agenda para a correção do 1.º veto).
      vetosAnteriores: 2,
    })
    if (!v.pass) {
      if (agenda?.consulta && v.code === 'horario_sem_fonte') return semFonteComConsulta()
      return { pass: false, code: v.code, reason: v.reason }
    }
    if (agenda?.consulta) {
      const vistos = [...agenda.livres, ...agenda.doContato]
      return horaCitadaSemFonte(corpo, fuso, ctx.now, vistos)
        ? semFonteComConsulta()
        : { pass: true }
    }
    if (!citaDiaEHoraSemData(corpo)) return { pass: true }
    return {
      pass: false,
      code: 'horario_sem_fonte',
      reason:
        'Você citou um dia e uma hora que nenhuma agenda confirmou: você não consulta a agenda por ' +
        'aqui, então esse horário pode não existir. Não cite dia nem hora; diga que a equipe ' +
        'confirma os horários e chame handoff_to_human.',
    }
  },
}

/** "Já registrei/anotei" só com uma escrita que teve efeito neste turno (hoje, só a passagem escreve). */
export const registroSemEfeitoGate: Gate = {
  name: 'registro_sem_efeito',
  evaluate: (ctx) => {
    if (!detectarAfirmacaoDeRegistro(ctx.body)) return { pass: true }
    const efeitos = efeitoDasChamadas(ctx.turnToolCalls ?? [])
    const ferramentas = ESCRITAS_QUE_REGISTRAM_O_INTERESSE
    if (ferramentas.some((f) => efeitos.produziuEfeito(f))) return { pass: true }
    const falhou = ferramentas.some((f) => efeitos.desfechoDe(f) === 'falhou')
    return {
      pass: false,
      code: 'registro_afirmado_sem_efeito',
      reason:
        'Você disse que o pedido ficou registrado, mas nada foi gravado neste turno' +
        (falhou ? ' (a tentativa falhou)' : '') +
        '. Diga ao paciente o que é verdade: nada ficou registrado ainda. Para a equipe receber o ' +
        'pedido, chame handoff_to_human e avise que vai passar para a equipe.',
      detail: { desfecho: falhou ? 'falhou' : 'nao_tentada' },
    }
  },
}
