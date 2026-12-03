'use client'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { saveAppearance } from '@/lib/appearance/actions'
import type { Theme } from '@/lib/appearance/color'
import {
  BORDER_WIDTHS,
  DEFAULT_APPEARANCE,
  FONT_SIZES,
  INITIAL_APPEARANCE_STATE,
  RADII,
  THEMES,
  type Appearance,
  type AppearanceFormState,
} from '@/lib/appearance/schema'
import { AccentField } from './AccentField'
import { AppearancePreview } from './AppearancePreview'
import { Choice, ChoiceTitle } from './Choice'

/**
 * Aparência da clínica: as escolhas à esquerda e a pré-visualização à direita. Nada vale para a
 * equipe antes de "Guardar"; "Repor padrão" só preenche o padrão no formulário.
 */
export function AppearanceView({
  saved,
  personal,
}: {
  saved: Appearance
  /** Tema que esta pessoa escolheu neste navegador (vale sobre o da clínica, só para ela). */
  personal: Theme | null
}) {
  const t = useTranslations('appearance')
  const clinic = useRenderedClinic()
  const formId = useId()
  const logoId = useId()
  const [draft, setDraft] = useState<Appearance>(saved)
  const [accentText, setAccentText] = useState(saved.accent)
  const [notice, setNotice] = useState<'saved' | 'restored' | null>(null)
  const [state, formAction, pending] = useActionState<AppearanceFormState, FormData>(
    async (previous, form) => {
      setNotice(null)
      const result = await saveAppearance(clinic, previous, form)
      if (result.ok) {
        setAccentText((text) => text.trim().toUpperCase())
        setNotice('saved')
      }
      return result
    },
    INITIAL_APPEARANCE_STATE,
  )

  function patch(values: Partial<Appearance>) {
    setNotice(null)
    setDraft((current) => ({ ...current, ...values }))
  }

  function restore() {
    setDraft({ ...DEFAULT_APPEARANCE })
    setAccentText(DEFAULT_APPEARANCE.accent)
    setNotice('restored')
  }

  const options = <V extends string>(group: string, values: readonly V[]) =>
    values.map((value) => ({ value, label: t(`${group}.${value}` as never) as string }))

  return (
    <>
      <SettingsHeader
        group="account"
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            <Button type="button" variant="outline" disabled={pending} onClick={restore}>
              {t('reset')}
            </Button>
            <Button type="submit" form={formId} disabled={pending}>
              <Check aria-hidden="true" />
              {pending ? t('saving') : t('save')}
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        {state.error && !pending ? (
          <Alert variant="danger">{t(`errors.${state.error}`)}</Alert>
        ) : null}
        <p role="status" className="empty:hidden" data-testid="appearance-notice">
          {notice ? t(notice) : null}
        </p>

        <div className="grid items-start gap-4 desk:grid-cols-2">
          <Card className="min-w-0">
            <CardContent>
              <form
                id={formId}
                action={formAction}
                onSubmit={keepValues(formAction)}
                className="flex flex-col gap-5"
              >
                <div className="flex flex-col gap-2">
                  <Choice
                    name="theme"
                    title={t('theme.title')}
                    hint={t('theme.hint')}
                    value={draft.theme}
                    options={options('theme', THEMES)}
                    onChange={(theme) => patch({ theme })}
                  />
                  {personal && personal !== draft.theme ? (
                    <p className="text-xs text-muted-foreground" data-testid="theme-personal">
                      {t(`personal.${personal}`)}
                    </p>
                  ) : null}
                </div>
                <AccentField
                  draft={draft}
                  text={accentText}
                  viewerTheme={personal ?? saved.theme}
                  onChange={(text, accent) => {
                    setAccentText(text)
                    patch(accent ? { accent } : {})
                  }}
                />
                <Choice
                  name="font_size"
                  title={t('fontSize.title')}
                  hint={t('fontSize.hint')}
                  value={draft.font_size}
                  options={options('fontSize', FONT_SIZES)}
                  onChange={(font_size) => patch({ font_size })}
                />
                <Choice
                  name="border_width"
                  title={t('borderWidth.title')}
                  hint={t('borderWidth.hint')}
                  value={draft.border_width}
                  options={options('borderWidth', BORDER_WIDTHS)}
                  onChange={(border_width) => patch({ border_width })}
                />
                <Choice
                  name="radius"
                  title={t('radius.title')}
                  hint={t('radius.hint')}
                  value={draft.radius}
                  options={options('radius', RADII)}
                  onChange={(radius) => patch({ radius })}
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <ChoiceTitle id={logoId} title={t('logo.title')} hint={t('logo.hint')} />
                  {/* Liga na tarefa dos Arquivos (3.9). */}
                  <Button type="button" variant="outline" disabled aria-describedby={logoId}>
                    {t('logo.upload')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <AppearancePreview draft={draft} />
        </div>
      </div>
    </>
  )
}
