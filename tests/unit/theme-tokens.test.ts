import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')
const css = read('app/globals.css')

const TOKENS = [
  'bg',
  'sf',
  'sf2',
  'ink',
  'mut',
  'ln',
  'p',
  'pf',
  'pfh',
  'onp',
  'ps',
  'pt',
  'on',
  'ai',
  'ais',
  'ait',
  'ok',
  'oks',
  'wa',
  'was',
  'er',
  'ers',
  'r',
  'rs',
  'bw',
]

/** Declarações `--nome: valor` do primeiro bloco cujo seletor é exatamente `selector`. */
function block(selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '')
  return new Map([...clean.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}

const light = block(":root,\n[data-theme='light']")
const dark = block("[data-theme='dark']")

/** Luminância relativa do WCAG 2.x para uma cor `#rrggbb`. */
function luminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!match) throw new Error(`cor fora do formato #rrggbb: ${hex}`)
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(match[1].slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('cores do tema (app/globals.css)', () => {
  it.each(TOKENS)('--%s existe em :root', (name) => {
    expect(light.get(name)).toBeTruthy()
  })

  it.each(TOKENS)('--%s existe em [data-theme="dark"]', (name) => {
    expect(dark.get(name)).toBeTruthy()
  })

  it.each([
    ['claro', light],
    ['escuro', dark],
  ])('no tema %s o texto tem contraste de pelo menos 4,5', (_theme, vars) => {
    for (const [fg, bg] of [
      ['ink', 'bg'],
      ['mut', 'sf'],
      ['on', 'p'],
    ]) {
      const ratio = contrast(vars.get(fg) ?? '', vars.get(bg) ?? '')
      expect(ratio, `--${fg} sobre --${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  // Cada texto sobre os fundos em que aparece (telas, avisos, selos e links).
  const TEXT_PAIRS: [string, string[]][] = [
    ['mut', ['bg', 'sf', 'sf2', 'ps']],
    ['p', ['bg', 'sf', 'sf2', 'ps']],
    ['pt', ['bg', 'sf', 'ps', 'oks', 'was']],
    ['ok', ['sf', 'oks']],
    ['wa', ['sf', 'was']],
    ['er', ['bg', 'sf', 'ers']],
    ['ait', ['sf', 'ais']],
  ]

  it.each(TEXT_PAIRS.flatMap(([fg, backgrounds]) => backgrounds.map((bg) => [fg, bg] as const)))(
    '--%s sobre --%s tem contraste de pelo menos 4,5 nos dois temas',
    (fg, bg) => {
      for (const [theme, vars] of [
        ['claro', light],
        ['escuro', dark],
      ] as const) {
        const ratio = contrast(vars.get(fg) ?? '', vars.get(bg) ?? '')
        expect(ratio, theme).toBeGreaterThanOrEqual(4.5)
      }
    },
  )

  it('a cor da IA no tema claro é o violeta do desenho', () => {
    expect(light.get('ai')?.toUpperCase()).toBe('#5B43C4')
  })
})

const theme = block('@theme inline')
const aliases = block(':root,\n[data-theme]')
const referenced = (value = '') => /^var\(--([\w-]+)\)$/.exec(value)?.[1] ?? ''

/** Cor final de uma classe do Tailwind (`bg-card`, `border-input`...) num tema. */
function resolve(color: string, vars: Map<string, string>): string {
  if (color === 'white') return '#ffffff'
  const name = referenced(theme.get(`color-${color}`))
  return vars.get(aliases.has(name) ? referenced(aliases.get(name)) : name) ?? ''
}

/** Cor da primeira classe `<prefixo><cor>` escrita exatamente com esse prefixo. */
function classColor(source: string, prefix: string): string | undefined {
  return new RegExp(`(?<=[\\s'"])${prefix}([a-z][a-z-]*)(?=[\\s'"])`).exec(source)?.[1]
}

describe('contraste das peças de marcar (pelo menos 3)', () => {
  const [track, thumb] = read('components/ui/switch.tsx').split('<SwitchPrimitive.Thumb')
  const checkbox = read('components/ui/checkbox.tsx')

  describe.each([
    ['claro', light],
    ['escuro', dark],
  ])('tema %s', (_theme, vars) => {
    const check = (fg: string | undefined, bg: string | undefined, what: string) => {
      const ratio = contrast(resolve(fg ?? '', vars), resolve(bg ?? '', vars))
      expect(ratio, `${what}: ${fg} sobre ${bg}`).toBeGreaterThanOrEqual(3)
    }

    it.each(['unchecked', 'checked'])('interruptor %s: trilho e botão aparecem', (state) => {
      const trackColor = classColor(track, `data-${state}:bg-`)
      const thumbColor = classColor(thumb, `data-${state}:bg-`) ?? classColor(thumb, 'bg-')
      for (const surface of ['card', 'background']) check(trackColor, surface, 'trilho')
      check(thumbColor, trackColor, 'botão')
    })

    it('caixa de marcação desmarcada: a borda aparece', () => {
      const border = classColor(checkbox, 'border-')
      for (const surface of ['card', 'background']) check(border, surface, 'borda')
    })
  })
})
