import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../../app/globals.css', import.meta.url)), 'utf8')

const TOKENS = [
  'bg',
  'sf',
  'sf2',
  'ink',
  'mut',
  'ln',
  'p',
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

const light = block(':root')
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

  it('a cor da IA no tema claro é o violeta do desenho', () => {
    expect(light.get('ai')?.toUpperCase()).toBe('#5B43C4')
  })
})
