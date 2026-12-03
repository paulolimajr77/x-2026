// Como a administração mostra a moeda e a situação de uma clínica.
export const CURRENCY_SYMBOL = { EUR: '€', BRL: 'R$' } as const

export const CLINIC_STATUS_BADGE = {
  trial: 'brand',
  active: 'ok',
  suspended: 'danger',
  closed: 'neutral',
} as const

export const MEMBER_STATUS_BADGE: Record<string, 'ok' | 'warn' | 'neutral'> = {
  active: 'ok',
  invited: 'warn',
  inactive: 'neutral',
}
