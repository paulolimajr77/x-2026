import { AI_CURRENCY_SYMBOL } from '@/lib/ai/currency'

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

// Maior valor aceito num campo de dinheiro (100 milhões na moeda): longe do limite de precisão.
const MAX_INPUT_CENTS = 10_000_000_000

/**
 * Texto digitado num campo de valor -> centavos inteiros, ou null se não for um valor válido.
 * Aceita decimal ("100" = 100,00; "12,5" = 12,50), milhar com ponto ou espaço ("1.234,56")
 * e o símbolo da moeda. Não aceita negativo nem mais de duas casas. O "maior que zero" é
 * regra de quem usa o valor. `locale` fica na assinatura porque a tela é por idioma; os dois
 * idiomas da casa usam a vírgula como decimal.
 */
export function parseMoneyInput(text: string, locale: MoneyLocale): number | null {
  void locale
  const cleaned = text.replace(/R\$|€/g, '').trim()
  if (cleaned === '') return null

  let intPart: string
  let fraction = ''
  const comma = /^(\d{1,3}(?:[. \u00a0\u202f]\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(cleaned)
  if (comma) {
    intPart = comma[1].replace(/[. \u00a0\u202f]/g, '')
    fraction = comma[2] ?? ''
  } else {
    // "12.5": um único ponto seguido de 1 ou 2 dígitos é decimal ("1.234" segue sendo milhar).
    const dot = /^(\d+)\.(\d{1,2})$/.exec(cleaned)
    if (!dot) return null
    intPart = dot[1]
    fraction = dot[2]
  }

  const cents = Number(intPart) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= MAX_INPUT_CENTS ? cents : null
}

/** Taxa em pontos-base -> percentual no idioma (2300 -> "23%", 650 -> "6,5%"). */
export function formatRateBp(bp: number, locale: MoneyLocale): string {
  return `${new Intl.NumberFormat(locale).format(bp / 100)}%`
}

/** Centavos -> texto de um campo de valor ("15000" -> "150,00"). Volta por parseMoneyInput. */
export function centsToInput(cents: number): string {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new TypeError(
      `Os centavos têm de ser um inteiro não negativo (recebido: ${String(cents)})`,
    )
  }
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
}

// ---- IA: sempre em dólar, em micros (1 centavo = 10.000 micros). ----

/** Preço por 1 milhão de tokens (porte de preco-do-modelo.ts): 0 é grátis; null é desconhecido. */
export function formatUsdPerMtok(micros: number | null | undefined, locale: string): string | null {
  if (micros == null || !Number.isFinite(micros) || micros < 0) return null
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(micros / 1_000_000)
}

/** 4200000 -> "US$ 4,20"; 600 -> "US$ 0,0006". Até 6 casas (1 micro) e no mínimo 2: gasto de fração de centavo aparece. */
export function formatUsdMicros(micros: number, locale = 'pt-BR'): string {
  const safe = Number.isFinite(micros) && micros > 0 ? micros : 0
  const amount = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(safe / 1_000_000)
  return `${AI_CURRENCY_SYMBOL} ${amount}`
}

// Teto do banco para um preço: US$ 10.000 por 1 milhão de tokens.
const MAX_USD_PER_MTOK_MICROS = 10_000_000_000

/** Preço digitado ("2,50", "0.075") -> micros por 1 milhão de tokens, ou null se não valer. */
export function parseUsdPerMtok(text: string): number | null {
  const match = /^(\d{1,5})(?:[.,](\d{1,6}))?$/.exec(text.trim())
  if (!match) return null
  const micros = Number(match[1]) * 1_000_000 + Number((match[2] ?? '').padEnd(6, '0'))
  return micros <= MAX_USD_PER_MTOK_MICROS ? micros : null
}

/** Volta de parseUsdPerMtok: 2500000 -> "2,50"; 75000 -> "0,075". */
export function usdMicrosToInput(micros: number): string {
  const fraction = String(micros % 1_000_000)
    .padStart(6, '0')
    .replace(/0{1,4}$/, '')
  return `${Math.floor(micros / 1_000_000)},${fraction}`
}

// --- Leitura e escrita de preço em texto livre (travas da IA, porte do Deskcomm lib/money.ts) ---

/** Moedas que a clínica usa; o texto da IA só lê o sinal de moeda de quem a clínica serve. */
export const MOEDAS_SERVIDAS = ['BRL', 'EUR'] as const

const LOCALE_DA_MOEDA: Readonly<Record<string, string>> = { BRL: 'pt-BR', EUR: 'pt-PT' }
const localeDa = (moeda: string) => LOCALE_DA_MOEDA[moeda] ?? 'pt-BR'

/** Separadores da moeda pelo mesmo Intl que a escreve (BRL: "," e "."; EUR: "," e espaço). */
function separadoresDaMoeda(moeda: string): { decimal: string; grupo: string } {
  const partes = new Intl.NumberFormat(localeDa(moeda), {
    style: 'currency',
    currency: moeda in LOCALE_DA_MOEDA ? moeda : 'BRL',
  }).formatToParts(12345.6)
  return {
    grupo: partes.find((p) => p.type === 'group')?.value ?? '.',
    decimal: partes.find((p) => p.type === 'decimal')?.value ?? ',',
  }
}

/**
 * Valor digitado ou escrito pela IA -> centavos ("249,90", "249.90", "1.234,56", "1,234.56").
 * Grupo de milhar tem sempre 3 dígitos; o último sinal é o decimal quando os dois aparecem; o
 * sinal solitário segue a moeda. Null quando não dá para ler. Porte do Deskcomm.
 */
export function parseReaisToCents(input: string, moeda = 'BRL'): number | null {
  const raw = input.trim()
  if (raw.length === 0 || !/^[\d.,\s]+$/.test(raw)) return null
  const s = raw.replace(/\s/g, '')
  const { decimal: decimalDaMoeda, grupo: grupoDaMoeda } = separadoresDaMoeda(moeda)
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  const papelDoSinal = (sinal: ',' | '.'): 'decimal' | 'grupo' | 'semRegra' =>
    sinal === decimalDaMoeda ? 'decimal' : sinal === grupoDaMoeda ? 'grupo' : 'semRegra'

  let decimalSep = ''
  if (lastComma >= 0 && lastDot >= 0) {
    decimalSep = lastComma > lastDot ? ',' : '.'
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sinal: ',' | '.' = lastComma >= 0 ? ',' : '.'
    const pos = lastComma >= 0 ? lastComma : lastDot
    const digitosDepois = s.length - pos - 1
    const papel = s.indexOf(sinal) !== pos ? 'grupo' : papelDoSinal(sinal)
    if (papel === 'grupo') decimalSep = digitosDepois === 3 ? '' : sinal
    else if (papel === 'decimal') decimalSep = sinal
    else decimalSep = sinal === ',' ? ',' : digitosDepois === 3 ? '' : '.'
  }

  let normalized: string
  if (decimalSep === '') {
    normalized = s.replace(/[.,]/g, '')
  } else {
    const cut = decimalSep === ',' ? lastComma : lastDot
    const inteiro = s.slice(0, cut).replace(/[.,]/g, '')
    const frac = s.slice(cut + 1)
    if (!/^\d*$/.test(frac)) return null
    normalized = `${inteiro || '0'}.${frac}`
  }
  const n = Number(normalized)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

/** Centavos -> "100,00 €" / "R$ 100,00" na moeda dada (moeda fora das servidas cai no real). */
export function formatCents(cents: number, moeda: string): string {
  const servida = (MOEDAS_SERVIDAS as readonly string[]).includes(moeda) ? moeda : 'BRL'
  return new Intl.NumberFormat(localeDa(servida), { style: 'currency', currency: servida }).format(
    (cents ?? 0) / 100,
  )
}

/** Centavos -> "€ 1000,00" / "R$ 100,00": símbolo antes, vírgula decimal e sem milhar, a forma que as travas da IA leem como preço. */
export function centsAsPriceText(cents: number, moeda: string): string {
  const simbolo = moeda === 'EUR' ? '€' : 'R$'
  return `${simbolo} ${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
}
