// Dado de saúde numa mensagem (2.13, código novo; o Deskcomm não tem). A IA que fala com o paciente
// não lê prontuário (lei 4) e a conversa de WhatsApp pode ser vista por quem pega o celular: a
// mensagem não pode trazer resultado de exame, diagnóstico, receita ou condição sensível da pessoa.
// Conservador de propósito (veto é bloqueio de envio): só a FORMA "dado de SAÚDE DA PESSOA" —
// registro dela ("seu laudo"), resultado ("o exame deu positivo") ou condição sensível atribuída a ela
// ("você está grávida"). Nome de especialidade, preparo e logística ("a consulta de fisioterapia é às
// 9", "pode trazer os exames", "o doutor vai avaliar") ficam de fora. Exportado para a 2.17 (modelos
// de mensagem automática) e a 2.12d (memória do paciente).

export type CategoriaDeSaude = 'registro' | 'resultado' | 'condicao'

export interface DadoDeSaude {
  found: boolean
  /** Rótulos fechados (nunca o trecho da mensagem, que pode ter o nome da doença). */
  terms: CategoriaDeSaude[]
}

const normalizar = (texto: string): string =>
  texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')

const POSSESSIVO = String.raw`(?:o\s+|a\s+)?(?:seu|sua|teu|tua)`
const VOCE = String.raw`(?:voce|vc|tu|o\s+senhor|a\s+senhora|o\s+paciente|a\s+paciente)`

// Condição sensível: categoria especial do RGPD/LGPD (saúde mental, infecciosa, gravidez, oncológica,
// crônica). Radical, sem fronteira à direita, para pegar flexão ("grávida", "grávido").
const CONDICAO = String.raw`(?:hiv|aids|sida|hepatite|cancer|cancro|tumor|leucemia|depress\w*|ansiedade|panico|bipolar|esquizofreni\w*|transtorno\w*|perturbac\w*|burnout|anorexia|bulimia|autis\w*|tdah|dependencia\s+quimica|alcoolis\w*|diabet\w*|hipertens\w*|epilep\w*|convuls\w*|gravid\w*|gestante|gestacao|aborto|infertil\w*|sifilis|herpes|hpv|tuberculose|covid|avc|infarto|cardiopati\w*|insuficiencia\s+\w+)`

const REGISTRO = new RegExp(
  String.raw`\b${POSSESSIVO}\s+(?:diagnostico|laudo|prontuario|historico\s+(?:clinico|medico)|ficha\s+(?:clinica|medica)|relatorio\s+(?:clinico|medico)|processo\s+(?:clinico|medico)|historial\s+(?:clinico|medico)|receita|prescricao|atestado|exames?\s+de\s+\w+|tratamento\s+(?:de|para|da|do)|medicacao|medicamentos?|doenca|quadro\s+clinico|internamento\s+(?:foi|por|devido))\b|\b(?:pelo|no|segundo)\s+(?:seu|teu)\s+(?:processo|prontuario)\b`,
)

const RESULTADO = [
  // "o resultado do exame", "resultados das análises", "o resultado deu positivo"
  new RegExp(
    String.raw`\b(?:o\s+)?resultados?\s+(?:d[oa]s?\s+)?(?:seus?\s+|suas?\s+)?(?:exames?|analises?|biopsia|ressonancia|tomografia|ecografia|ultrassom|hemograma|teste)\b`,
  ),
  /\b(?:exame|analise|teste|biopsia|ecografia|ressonancia|tomografia|hemograma)\s+(?:\w+\s+){0,3}(?:deu|veio|acusou|detectou|mostrou|revelou|indica|indicou|confirmou)\b/,
  // "o seu exame está normal", "a sua análise ficou alterada"
  new RegExp(
    String.raw`\b${POSSESSIVO}\s+(?:exames?|analises?|teste|biopsia|ecografia|ressonancia|tomografia|hemograma)\s+(?:\w+\s+){0,2}(?:esta|estao|ficou|ficaram|e|foi)\s+(?:\w+\s+)?(?:normal|normais|alterad\w+|bom|boa|bons|boas|ruim|ruins)`,
  ),
  /\b(?:deu|veio|testou|ficou)\s+(?:positivo|negativo|alterado|reagente)\b/,
  // "o seu raio-x está pronto": marcar o exame ("a sua radiografia é às 10h") não entra.
  new RegExp(
    String.raw`\b${POSSESSIVO}\s+(?:raio[\s-]?x|radiografia|tomografia|ressonancia|ecografia|ultrassom)\s+(?:ja\s+)?(?:esta|ficou)\s+(?:pront[oa]|disponivel)`,
  ),
]

const COMO_CONDICAO = [
  // "você está grávida", "você tem depressão", "o paciente sofre de ansiedade"
  new RegExp(
    String.raw`\b${VOCE}\s+(?:\w+\s+){0,2}(?:tem|possui|sofre\s+de|esta\s+com|apresenta|esta|e|foi\s+diagnosticad[oa]\s+com|testou\s+positivo\s+(?:para|a|de))\s+(?:um[a]?\s+|uma\s+)?(?:\w+\s+){0,1}${CONDICAO}`,
  ),
  // Sem sujeito escrito, no começo da frase (pt-PT): "Está grávida", "Tem depressão", "Sofre de ansiedade".
  new RegExp(String.raw`(?:^|[.!?]\s+)(?:esta|tem|sofre\s+de)\s+(?:um[a]?\s+)?${CONDICAO}`),
  // "a sua gravidez", "o seu cancro", "seu quadro de depressão"
  new RegExp(
    String.raw`\b${POSSESSIVO}\s+(?:quadro\s+de\s+|caso\s+de\s+|historico\s+de\s+)?${CONDICAO}`,
  ),
  // "tratamento para a depressão" (de quem recebe a mensagem, com "seu/sua" perto)
  new RegExp(String.raw`\b(?:seu|sua|teu|tua)\s+tratamento\s+(?:\w+\s+){0,3}${CONDICAO}`),
]

/** A mensagem fala de dado de saúde da pessoa? Pura; pt-BR e pt-PT. */
export function detectHealthData(texto: string): DadoDeSaude {
  const t = normalizar(texto)
  const terms: CategoriaDeSaude[] = []
  if (REGISTRO.test(t)) terms.push('registro')
  if (RESULTADO.some((re) => re.test(t))) terms.push('resultado')
  if (COMO_CONDICAO.some((re) => re.test(t))) terms.push('condicao')
  return { found: terms.length > 0, terms }
}

export function renderVetoDeDadoDeSaude(terms: readonly CategoriaDeSaude[]): string {
  const o = terms.includes('resultado')
    ? 'resultado de exame ou teste'
    : terms.includes('registro')
      ? 'registro clínico (laudo, receita, diagnóstico, tratamento)'
      : 'condição de saúde da pessoa'
  return (
    `Sua mensagem fala de ${o} do paciente. A conversa de WhatsApp pode ser vista por outras ` +
    'pessoas e você não tem acesso a prontuário nem pode comentar saúde individual. REESCREVA sem ' +
    'citar dado de saúde: trate só de horário, endereço, preço e orientação geral da clínica, e ' +
    'diga que quem pode falar disso é o profissional, na consulta (ou passe para uma pessoa).'
  )
}
