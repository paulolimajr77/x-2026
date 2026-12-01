export type Currency = 'BRL' | 'EUR'
export type MoneyLocale = 'pt-BR' | 'pt-PT'

/**
 * Formata um valor em centavos na moeda e no idioma informados.
 * Dinheiro nunca é `float`: a entrada tem de ser um inteiro de centavos.
 */
export function formatMoney(
  cents: number | bigint,
  currency: Currency,
  locale: MoneyLocale,
): string {
  if (typeof cents !== 'bigint' && !Number.isInteger(cents)) {
    throw new TypeError(`Os centavos têm de ser um número inteiro (recebido: ${String(cents)})`)
  }

  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency })

  return formatter.format(typeof cents === 'bigint' ? toDecimalString(cents) : cents / 100)
}

// bigint vira texto decimal para não perder precisão na conversão para `number`
function toDecimalString(cents: bigint): `${number}` {
  const sign = cents < 0n ? '-' : ''
  const absolute = cents < 0n ? -cents : cents
  const fraction = (absolute % 100n).toString().padStart(2, '0')

  return `${sign}${absolute / 100n}.${fraction}` as `${number}`
}
