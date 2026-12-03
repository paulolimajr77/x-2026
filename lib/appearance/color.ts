// Cor principal escolhida pela clínica (tarefa 1.24).
//
// Os botões usam a cor escolhida, com texto branco ou preto conforme o contraste. Links, ícones e
// detalhes usam um tom ajustado, com pelo menos 4,5:1 sobre o PIOR fundo do tema. O principal
// suave e o texto sobre ele saem do mesmo tom. A cor padrão devolve as cores do desenho.

export type Theme = 'light' | 'dark'

export const DEFAULT_ACCENT = '#0A6E78'

/** Fundos e textos fixos de cada tema; os mesmos de app/globals.css (o teste confere). */
export const THEME_SURFACES = {
  light: { bg: '#F4F6FB', sf: '#FFFFFF', sf2: '#F0F2F8', ink: '#141C33', mut: '#556079' },
  dark: { bg: '#141414', sf: '#1C1C1C', sf2: '#262626', ink: '#EDEDED', mut: '#ADADAD' },
} as const

/** Variáveis CSS que dependem da cor principal. */
export type AccentVariables = {
  /** Tom ajustado: ícones, marcas, bordas de destaque, foco. */
  '--p': string
  /** Preenchimento do botão: a cor escolhida. */
  '--pf': string
  /** Preenchimento do botão sob o mouse. */
  '--pfh': string
  /** Texto sobre o botão. */
  '--on': string
  /** Texto sobre o tom ajustado (caixas e interruptores marcados). */
  '--onp': string
  /** Principal suave (fundos de selos, item ativo). */
  '--ps': string
  /** Texto sobre o suave e links. */
  '--pt': string
}

// Cores do desenho para a cor padrão.
const DEFAULT_VARIABLES: Record<Theme, AccentVariables> = {
  light: {
    '--p': '#0A6E78',
    '--pf': '#0A6E78',
    '--pfh': '#09636C',
    '--on': '#FFFFFF',
    '--onp': '#FFFFFF',
    '--ps': '#DFF2F3',
    '--pt': '#07555D',
  },
  dark: {
    '--p': '#4FD1DB',
    '--pf': '#4FD1DB',
    '--pfh': '#61D6DF',
    '--on': '#141414',
    '--onp': '#141414',
    '--ps': '#1F3234',
    '--pt': '#9BE8EE',
  },
}

const HEX = /^#[0-9a-f]{6}$/i
const MIN_TEXT = 4.5

type Rgb = [number, number, number]

function rgb(hex: string): Rgb {
  if (!HEX.test(hex)) throw new Error('invalid_color')
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
}

const toHex = (channels: number[]) =>
  `#${channels
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Contraste do WCAG 2.x entre duas cores `#RRGGBB` (de 1 a 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const passes = (color: string, backgrounds: readonly string[]) =>
  backgrounds.every((bg) => contrastRatio(color, bg) >= MIN_TEXT)

const mix = (from: string, to: string, ratio: number) => {
  const a = rgb(from)
  const b = rgb(to)
  return toHex(a.map((v, i) => v + (b[i] - v) * ratio))
}

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => v / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  if (d === 0) return [0, 0, l]
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l]
}

function fromHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const sectors: Rgb[] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ]
  return toHex(sectors[Math.floor(h / 60) % 6].map((v) => (v + m) * 255))
}

/**
 * A própria cor, se já lê sobre todos os fundos; senão, a mesma matiz escurecida (tema claro) ou
 * clareada (tema escuro) até ler. No limite chega ao preto ou ao branco, que sempre leem.
 */
function fit(color: string, theme: Theme, backgrounds: readonly string[]): string {
  if (passes(color, backgrounds)) return color
  const [h, s, start] = toHsl(color)
  const step = theme === 'dark' ? 0.01 : -0.01
  for (let l = start + step; l > 0 && l < 1; l += step) {
    const candidate = fromHsl(h, s, l)
    if (passes(candidate, backgrounds)) return candidate
  }
  return theme === 'dark' ? '#FFFFFF' : '#000000'
}

const isDefault = (accent: string) => accent.toUpperCase() === DEFAULT_ACCENT

const pageBackgrounds = (theme: Theme) => {
  const s = THEME_SURFACES[theme]
  return [s.bg, s.sf, s.sf2]
}

/**
 * Tom usado em links, ícones e detalhes, com contraste de pelo menos 4,5:1 sobre o pior fundo do
 * tema. Cor que já passa volta igual. Lança `invalid_color` para o que não é `#RRGGBB`.
 */
export function readableAccent(accent: string, theme: Theme): string {
  rgb(accent)
  // No escuro a cor padrão tem o tom próprio do desenho.
  if (theme === 'dark' && isDefault(accent)) return DEFAULT_VARIABLES.dark['--p']
  return fit(accent, theme, pageBackgrounds(theme))
}

/** Branco ou preto, o que ler melhor sobre a cor (um dos dois sempre passa de 4,5). */
const textOn = (color: string) =>
  contrastRatio(color, '#FFFFFF') >= contrastRatio(color, '#000000') ? '#FFFFFF' : '#000000'

/** Todas as cores que dependem da principal, num tema. Tudo sai em `#RRGGBB` maiúsculo. */
export function accentVariables(accent: string, theme: Theme): AccentVariables {
  rgb(accent)
  if (isDefault(accent)) return { ...DEFAULT_VARIABLES[theme] }

  const surfaces = THEME_SURFACES[theme]
  const fill = accent.toUpperCase()
  const on = textOn(fill)
  const tone = readableAccent(fill, theme).toUpperCase()

  // O suave é a superfície tingida; a tinta diminui até o texto comum e o de apoio lerem nela.
  let ratio = theme === 'dark' ? 0.18 : 0.12
  let soft = mix(surfaces.sf, tone, ratio)
  while (ratio > 0 && !(passes(surfaces.mut, [soft]) && passes(surfaces.ink, [soft]))) {
    ratio -= 0.01
    soft = mix(surfaces.sf, tone, Math.max(ratio, 0))
  }

  return {
    '--p': tone,
    '--pf': fill,
    // Sob o mouse a cor se afasta do texto: o contraste só aumenta.
    '--pfh': mix(fill, on === '#FFFFFF' ? '#000000' : '#FFFFFF', 0.1),
    '--on': on,
    '--onp': textOn(tone),
    '--ps': soft,
    '--pt': fit(tone, theme, [soft, ...pageBackgrounds(theme)]),
  }
}
