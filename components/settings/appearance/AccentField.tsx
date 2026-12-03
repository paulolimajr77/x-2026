'use client'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { DEFAULT_ACCENT, readableAccent, type Theme } from '@/lib/appearance/color'
import { rootAppearance, type Appearance } from '@/lib/appearance/schema'
import { ChoiceTitle } from './Choice'

const FULL = /^#[0-9a-f]{6}$/i

/**
 * Cor principal: seletor do navegador e código. `text` é o que está escrito no campo (é o que vai
 * para o servidor, que recusa o que não for cor); a pré-visualização usa a última cor válida.
 */
export function AccentField({
  draft,
  text,
  viewerTheme,
  onChange,
}: {
  draft: Appearance
  text: string
  /** Tema que esta pessoa está vendo: o exemplo fica sobre o fundo dele. */
  viewerTheme: Theme
  onChange: (text: string, accent?: string) => void
}) {
  const t = useTranslations('appearance.accent')
  const id = useId()
  const tone = readableAccent(draft.accent, draft.theme).toUpperCase()
  const adjusted = draft.accent !== DEFAULT_ACCENT && tone !== draft.accent
  const sample = rootAppearance(draft, viewerTheme)

  function typed(value: string) {
    // Seis dígitos sem o "#": completa na hora.
    const next = /^[0-9a-f]{6}$/i.test(value.trim()) ? `#${value.trim()}` : value
    onChange(next, FULL.test(next.trim()) ? next.trim().toUpperCase() : undefined)
  }

  return (
    <div className="flex flex-col gap-2">
      <ChoiceTitle id={id} title={t('title')} hint={t('hint')} />
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="color"
          aria-label={t('picker')}
          data-testid="accent-picker"
          value={draft.accent.toLowerCase()}
          onChange={(e) => onChange(e.target.value.toUpperCase(), e.target.value.toUpperCase())}
          className="h-12 w-16 flex-none cursor-pointer rounded-box border bg-card p-1"
        />
        <Input
          name="accent"
          aria-label={t('code')}
          aria-describedby={`${id}-hint`}
          aria-invalid={!FULL.test(text.trim())}
          value={text}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => typed(e.target.value)}
          className="h-12 w-[9.5em] flex-none font-semibold max-desk:h-12"
        />
        <span
          {...sample.attributes}
          style={sample.variables as React.CSSProperties}
          className="flex flex-wrap items-center gap-3"
        >
          <span
            data-testid="accent-sample"
            className="inline-flex min-h-12 items-center rounded-lg border border-brand bg-primary px-4 text-sm font-bold text-primary-foreground"
          >
            {t('sample')}
          </span>
          <Badge variant="brand">{t('badge')}</Badge>
        </span>
      </div>
      {adjusted ? (
        <p className="text-xs text-muted-foreground" data-testid="accent-adjusted">
          {t('adjusted', { color: tone })}
        </p>
      ) : null}
    </div>
  )
}
