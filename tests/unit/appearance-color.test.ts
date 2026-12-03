// Cor principal da clínica (tarefa 1.24): o tom dos links e detalhes lê bem em qualquer fundo do
// tema, os botões usam a cor escolhida com texto legível, e só valor validado chega à página.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ACCENT,
  THEME_SURFACES,
  accentVariables,
  contrastRatio,
  readableAccent,
} from '@/lib/appearance/color'
import {
  DEFAULT_APPEARANCE,
  appearanceSchema,
  effectiveTheme,
  parseAppearance,
  rootAppearance,
} from '@/lib/appearance/schema'

const THEMES = ['light', 'dark'] as const
const backgrounds = (theme: (typeof THEMES)[number]) => {
  const s = THEME_SURFACES[theme]
  return [s.bg, s.sf, s.sf2]
}

// Extremos, cores muito claras e muito escuras, meios-tons e uma grade de cores.
const GRID = ['00', '40', '77', '80', 'BB', 'FF']
const SAMPLES = [
  '#FFFFFF',
  '#000000',
  '#FFFF00',
  '#0A0A0A',
  '#767676',
  '#7F7F7F',
  ...GRID.flatMap((r) => GRID.flatMap((g) => GRID.map((b) => `#${r}${g}${b}`))),
]

describe('readableAccent', () => {
  it('#FFFF00 no claro devolve um tom com contraste de pelo menos 4,5 sobre branco', () => {
    const tone = readableAccent('#FFFF00', 'light')
    expect(tone).not.toBe('#FFFF00')
    expect(contrastRatio(tone, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
  })

  it('#0A0A0A no escuro devolve um tom com contraste de pelo menos 4,5 sobre #141414', () => {
    const tone = readableAccent('#0A0A0A', 'dark')
    expect(tone).not.toBe('#0A0A0A')
    expect(contrastRatio(tone, '#141414')).toBeGreaterThanOrEqual(4.5)
  })

  it('cor que já passa volta igual', () => {
    expect(readableAccent(DEFAULT_ACCENT, 'light')).toBe(DEFAULT_ACCENT)
    expect(readableAccent('#5b2a86', 'light')).toBe('#5b2a86')
    expect(readableAccent('#FFCC66', 'dark')).toBe('#FFCC66')
  })

  it('a cor padrão no escuro é o #4FD1DB do desenho', () => {
    expect(readableAccent(DEFAULT_ACCENT, 'dark')).toBe('#4FD1DB')
    expect(readableAccent(DEFAULT_ACCENT.toLowerCase(), 'dark')).toBe('#4FD1DB')
  })

  it.each(THEMES)('no tema %s o tom lê bem contra o PIOR fundo, para qualquer cor', (theme) => {
    for (const color of SAMPLES) {
      const tone = readableAccent(color, theme)
      expect(tone, color).toMatch(/^#[0-9A-Fa-f]{6}$/)
      for (const bg of backgrounds(theme)) {
        expect(contrastRatio(tone, bg), `${color} → ${tone} sobre ${bg}`).toBeGreaterThanOrEqual(
          4.5,
        )
      }
    }
  })

  it('valor fora do formato é recusado (nunca vira estilo)', () => {
    expect(() => readableAccent('red', 'light')).toThrow()
    expect(() => readableAccent('#fff;}body{', 'dark')).toThrow()
  })
})

describe('variáveis derivadas da cor', () => {
  it.each(THEMES)('no tema %s todo texto derivado tem contraste de pelo menos 4,5', (theme) => {
    const s = THEME_SURFACES[theme]
    for (const color of SAMPLES) {
      const v = accentVariables(color, theme)
      const pairs: [string, string, string][] = [
        ['texto do botão', v['--on'], v['--pf']],
        ['texto do botão sob o mouse', v['--on'], v['--pfh']],
        ['texto sobre o detalhe preenchido', v['--onp'], v['--p']],
        ['texto sobre o suave', v['--pt'], v['--ps']],
        ['apoio sobre o suave', s.mut, v['--ps']],
        ['texto comum sobre o suave', s.ink, v['--ps']],
        ...backgrounds(theme).map((bg): [string, string, string] => ['link', v['--pt'], bg]),
      ]
      for (const [what, fg, bg] of pairs) {
        expect(
          contrastRatio(fg, bg),
          `${color}: ${what} (${fg} sobre ${bg})`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('o botão usa exatamente a cor escolhida', () => {
    expect(accentVariables('#ffff00', 'light')['--pf']).toBe('#FFFF00')
    expect(accentVariables('#ffff00', 'light')['--on']).toBe('#000000')
    expect(accentVariables('#0A0A0A', 'dark')['--pf']).toBe('#0A0A0A')
    expect(accentVariables('#0A0A0A', 'dark')['--on']).toBe('#FFFFFF')
  })
})

describe('a cor padrão e os fundos batem com app/globals.css', () => {
  const css = readFileSync(fileURLToPath(new URL('../../app/globals.css', import.meta.url)), 'utf8')
  const block = (start: string) => {
    const body = css.slice(css.indexOf(`\n${start} {`)).split('}')[0]
    return Object.fromEntries(
      [...body.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6});/g)].map((m) => [
        m[1],
        m[2].toUpperCase(),
      ]),
    )
  }
  const blocks = {
    light: block(":root,\n[data-theme='light']"),
    dark: block("[data-theme='dark']"),
  }

  it.each(THEMES)('tema %s', (theme) => {
    const vars = accentVariables(DEFAULT_ACCENT, theme)
    for (const name of ['--p', '--ps', '--pt', '--on'] as const) {
      expect(vars[name], name).toBe(blocks[theme][name])
    }
    expect(vars['--pf']).toBe(blocks[theme]['--p'])
    for (const [key, value] of Object.entries(THEME_SURFACES[theme])) {
      expect(value, key).toBe(blocks[theme][`--${key}`])
    }
  })
})

describe('esquema da aparência', () => {
  const valid = {
    theme: 'dark',
    accent: '#5b2a86',
    font_size: 'large',
    border_width: 'strong',
    radius: 'round',
  }

  it('aceita as escolhas válidas e guarda a cor em maiúsculas', () => {
    expect(appearanceSchema.parse(valid)).toEqual({ ...valid, accent: '#5B2A86' })
  })

  it.each(['red', '#12', '#12345G', '#1234567', '123456', '#123456;color:red', ''])(
    'recusa a cor %j',
    (accent) => {
      expect(appearanceSchema.safeParse({ ...valid, accent }).success).toBe(false)
    },
  )

  it.each(['theme', 'font_size', 'border_width', 'radius'])('recusa valor inventado em %s', (k) => {
    expect(appearanceSchema.safeParse({ ...valid, [k]: 'x" onload="y' }).success).toBe(false)
  })

  it('linha ausente ou inválida cai no padrão', () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance({ ...valid, accent: 'red' })).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance(valid).theme).toBe('dark')
  })

  it('a preferência do navegador vale sobre o tema da clínica; valor estranho é ignorado', () => {
    expect(effectiveTheme('light', 'dark')).toBe('dark')
    expect(effectiveTheme('dark', 'light')).toBe('light')
    expect(effectiveTheme('dark', undefined)).toBe('dark')
    expect(effectiveTheme('dark', 'azul')).toBe('dark')
    expect(effectiveTheme('light', '"><script>')).toBe('light')
  })

  it('atributos e variáveis da raiz só têm valores conhecidos', () => {
    const root = rootAppearance(parseAppearance(valid), 'light')
    expect(root.attributes).toEqual({
      'data-theme': 'light',
      'data-fs': 'large',
      'data-bw': 'strong',
      'data-radius': 'round',
    })
    expect(root.variables).toEqual(accentVariables('#5B2A86', 'light'))
    for (const value of Object.values(root.variables)) expect(value).toMatch(/^#[0-9A-F]{6}$/)
  })
})
