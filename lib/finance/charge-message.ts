// Texto da cobrança pelo WhatsApp. Módulo puro: recebe os dados e o idioma e devolve o texto, que
// vem dos arquivos de idioma (finance.chargeMessage). Só entram nome, clínica, valor e vencimento:
// a descrição do lançamento pode dizer o tratamento, e dado de saúde não vai na mensagem.
import { createTranslator } from 'next-intl'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

export type ChargeMessageInput = {
  firstName: string
  clinicName: string
  /** Valor já formatado na moeda da clínica. */
  amount: string
  /** Vencimento já formatado no idioma. */
  dueDate: string
}

export type ChargeLocale = 'pt-BR' | 'pt-PT'

const MESSAGES = { 'pt-BR': ptBR, 'pt-PT': ptPT } as const

export function chargeMessage(input: ChargeMessageInput, locale: ChargeLocale): string {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'finance' })
  // Só os quatro campos seguem para o texto; qualquer outro que venha junto é descartado.
  return t('chargeMessage', {
    firstName: input.firstName,
    clinicName: input.clinicName,
    amount: input.amount,
    dueDate: input.dueDate,
  })
}
