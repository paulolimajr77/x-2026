import { easterOffset, fixed, sortHolidays, type Holiday } from './holidays'
import type { CountryConfig } from './index'

export const PT: CountryConfig = {
  currency: 'EUR',
  defaultLocale: 'pt-PT',
  defaultTimezone: 'Europe/Lisbon',
  taxIdKinds: ['nif'],
  phonePrefix: '+351',
  postalCodePattern: /^\d{4}-?\d{3}$/,
  paymentMethods: [
    'mbway',
    'multibanco',
    'cash',
    'debit_card',
    'credit_card',
    'sepa_transfer',
    'wallet_link',
    'other',
  ],
  insuranceStarterList: [
    'ADSE',
    'SNS',
    'Médis',
    'Multicare',
    'AdvanceCare',
    'Allianz Saúde',
    'Fidelidade',
    'Ageas Saúde',
  ],
  nationalHolidays: (year): Holiday[] =>
    sortHolidays([
      fixed(year, '01-01', 'new_year'),
      { date: easterOffset(year, -2), key: 'good_friday' },
      { date: easterOffset(year, 0), key: 'easter' },
      fixed(year, '04-25', 'freedom_day'),
      fixed(year, '05-01', 'labour_day'),
      { date: easterOffset(year, 60), key: 'corpus_christi' },
      fixed(year, '06-10', 'portugal_day'),
      fixed(year, '08-15', 'assumption'),
      fixed(year, '10-05', 'republic_day_pt'),
      fixed(year, '11-01', 'all_saints'),
      fixed(year, '12-01', 'restoration_independence'),
      fixed(year, '12-08', 'immaculate_conception'),
      fixed(year, '12-25', 'christmas'),
    ]),
  suggestedHolidays: (year): Holiday[] => [
    { date: easterOffset(year, -47), key: 'carnival_tuesday' },
  ],
}
