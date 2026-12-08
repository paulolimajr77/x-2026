// Preço do atendimento avulso fora da tabela (1.32-I): a linha "Preço alterado por Ana em
// 07/03 às 14:30: <justificativa>" do painel e o valor que o "Editar atendimento" mostra.
import type { useTranslations } from 'next-intl'
import { tablePrice } from './price'
import type { ChargeKind } from './read'

export type PriceChange = {
  /** Quando o preço saiu da tabela (price_changed_at). */
  at: string
  byName: string
  note: string | null
}

/** O `t` do namespace `agenda`. */
type Translate = ReturnType<typeof useTranslations<'agenda'>>

/** Só para quem vê valores; o dia é o do fuso da clínica. */
export function priceChangeLine(
  change: PriceChange | null,
  seeMoney: boolean,
  timezone: string,
  locale: string,
  t: Translate,
): string | null {
  if (!change || !seeMoney) return null
  // Mesmo formato da linha de quem trocou a situação: dia e hora no fuso da clínica.
  const at = new Date(change.at)
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: timezone, ...options }).format(at)
  return t('panel.priceChanged', {
    name: change.byName,
    date: part({ day: '2-digit', month: '2-digit' }),
    time: part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    note: change.note ?? '',
  })
}

/**
 * O valor do avulso no "Editar atendimento": no mesmo avulso (mesmo serviço e profissional) fica o
 * gravado (o servidor o mantém); trocando serviço, profissional ou o tipo de cobrança, vale o de
 * tabela, nunca o valor antigo da tela.
 */
export function editPriceDefault(input: {
  sameService: boolean
  sameProfessional: boolean
  chargeKind: ChargeKind
  /** Nulo para quem não vê valores. */
  ownPriceCents: number | null
  servicePriceCents: number | null
  professionalPriceCents: number | null
}): { keeps: boolean; cents: number | null } {
  const keeps = input.sameService && input.sameProfessional && input.chargeKind === 'single'
  if (keeps) return { keeps, cents: input.ownPriceCents }
  if (input.servicePriceCents === null) return { keeps, cents: null }
  return {
    keeps,
    cents: tablePrice({
      servicePriceCents: input.servicePriceCents,
      professionalPriceCents: input.professionalPriceCents,
    }),
  }
}

/**
 * O bloco do valor só para leitura (Agendar e Editar): quem não vê valores não recebe o valor (nem
 * "Sem preço de tabela"); a dica, o erro e o "Alterar preço" continuam se houver.
 */
export function readOnlyPrice(input: {
  seeMoney: boolean
  allowed: boolean
  hint: boolean
  error: boolean
}): { visible: boolean; value: boolean } {
  return {
    visible: input.seeMoney || input.allowed || input.hint || input.error,
    value: input.seeMoney,
  }
}

/**
 * "Alterar preço" (Agendar e Editar): aberto, valor digitado e justificativa valem para o serviço
 * e o profissional em que foram abertos. Trocar um deles ou "Cancelar alteração" apaga tudo (voltar
 * ao serviço não reabre) e vale de novo o preço sem alteração.
 */
export type PriceOverrideState = {
  /** `serviço|profissional`. */
  key: string
  open: boolean
  /** Valor digitado; nulo = o padrão (tabela, ou o gravado no mesmo avulso do Editar). */
  text: string | null
  note: string
}

export type PriceOverrideAction =
  | { type: 'key'; key: string }
  | { type: 'open' }
  | { type: 'cancel' }
  | { type: 'price'; text: string }
  | { type: 'note'; note: string }

export function startPriceOverride(key: string): PriceOverrideState {
  return { key, open: false, text: null, note: '' }
}

export function priceOverrideStep(
  state: PriceOverrideState,
  action: PriceOverrideAction,
): PriceOverrideState {
  switch (action.type) {
    case 'key':
      return action.key === state.key ? state : startPriceOverride(action.key)
    case 'open':
      return { ...state, open: true }
    case 'cancel':
      return startPriceOverride(state.key)
    case 'price':
      return { ...state, text: action.text }
    case 'note':
      return { ...state, note: action.note }
  }
}
