import { easterOffset, fixed, sortHolidays, type Holiday } from './holidays'
import type { CountryConfig } from './index'

// Operadoras do doc 12 §16d (só nomes: convênio é só registro para consulta).
const INSURANCE = [
  'Allianz Saúde',
  'Amil',
  'Bradesco Saúde',
  'Care Plus',
  'Cassi',
  'Geap',
  'Golden Cross',
  'Hapvida',
  'NotreDame Intermédica',
  'Omint',
  'Porto Saúde',
  'Postal Saúde',
  'Prevent Senior',
  'Saúde Caixa',
  'SulAmérica',
  'Unimed',
]

export const BR: CountryConfig = {
  currency: 'BRL',
  defaultLocale: 'pt-BR',
  defaultTimezone: 'America/Sao_Paulo',
  taxIdKinds: ['cpf', 'cnpj'],
  phonePrefix: '+55',
  postalCodePattern: /^\d{5}-?\d{3}$/,
  paymentMethods: [
    'pix',
    'cash',
    'debit_card',
    'credit_card',
    'boleto',
    'bank_transfer',
    'wallet_link',
    'wellhub',
    'totalpass',
    'other',
  ],
  insuranceStarterList: INSURANCE,
  nationalHolidays: (year): Holiday[] =>
    sortHolidays([
      fixed(year, '01-01', 'new_year'),
      { date: easterOffset(year, -2), key: 'good_friday' },
      fixed(year, '04-21', 'tiradentes'),
      fixed(year, '05-01', 'labour_day'),
      fixed(year, '09-07', 'independence_br'),
      fixed(year, '10-12', 'our_lady_aparecida'),
      fixed(year, '11-02', 'all_souls'),
      fixed(year, '11-15', 'republic_day'),
      fixed(year, '11-20', 'black_awareness'),
      fixed(year, '12-25', 'christmas'),
    ]),
  suggestedHolidays: (year): Holiday[] =>
    sortHolidays([
      { date: easterOffset(year, -48), key: 'carnival_monday' },
      { date: easterOffset(year, -47), key: 'carnival_tuesday' },
      { date: easterOffset(year, 60), key: 'corpus_christi' },
    ]),
}
