// Aparência da clínica (tarefa 1.24): escolhas aceitas e o que vai para o elemento raiz.
// Nada daqui vira atributo ou estilo sem passar pelo esquema.
import { z } from 'zod'
import { DEFAULT_ACCENT, accentVariables, type AccentVariables, type Theme } from './color'

export const THEMES = ['light', 'dark'] as const
export const FONT_SIZES = ['compact', 'default', 'large'] as const
export const BORDER_WIDTHS = ['thin', 'medium', 'strong'] as const
export const RADII = ['square', 'soft', 'round'] as const

export const appearanceSchema = z.object({
  theme: z.enum(THEMES),
  accent: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i)
    .transform((value) => value.toUpperCase()),
  font_size: z.enum(FONT_SIZES),
  border_width: z.enum(BORDER_WIDTHS),
  radius: z.enum(RADII),
})

export type Appearance = z.infer<typeof appearanceSchema>

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'light',
  accent: DEFAULT_ACCENT,
  font_size: 'default',
  border_width: 'thin',
  radius: 'soft',
}

/** Linha do banco (ou nada): o que não for exatamente válido cai no padrão. */
export function parseAppearance(row: unknown): Appearance {
  const parsed = appearanceSchema.safeParse(row)
  return parsed.success ? parsed.data : { ...DEFAULT_APPEARANCE }
}

/** Cookie com o tema que a pessoa escolheu neste navegador. Não vai para o banco. */
export const THEME_COOKIE = 'theme_pref'

export const themeSchema = z.enum(THEMES)

/** A escolha válida do navegador vale sobre o tema da clínica. */
export function personalTheme(cookieValue: string | undefined): Theme | null {
  const parsed = themeSchema.safeParse(cookieValue)
  return parsed.success ? parsed.data : null
}

export const effectiveTheme = (clinicTheme: Theme, cookieValue: string | undefined): Theme =>
  personalTheme(cookieValue) ?? clinicTheme

export type RootAppearanceValues = {
  attributes: {
    'data-theme': Theme
    'data-fs': Appearance['font_size']
    'data-bw': Appearance['border_width']
    'data-radius': Appearance['radius']
  }
  variables: AccentVariables
}

/** Atributos e variáveis do elemento raiz, para uma aparência já validada. */
export function rootAppearance(appearance: Appearance, cookieValue?: string): RootAppearanceValues {
  const theme = effectiveTheme(appearance.theme, cookieValue)
  return {
    attributes: {
      'data-theme': theme,
      'data-fs': appearance.font_size,
      'data-bw': appearance.border_width,
      'data-radius': appearance.radius,
    },
    variables: accentVariables(appearance.accent, theme),
  }
}

export type AppearanceFormState = {
  ok: boolean
  error: 'forbidden' | 'clinicChanged' | 'invalidAccent' | 'invalidValue' | 'generic' | null
}

export const INITIAL_APPEARANCE_STATE: AppearanceFormState = { ok: false, error: null }
