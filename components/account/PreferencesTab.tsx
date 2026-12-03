'use client'
import { useTranslations } from 'next-intl'
import { useId, useState, useSyncExternalStore } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  AGENDA_VIEWS,
  PANEL_MODES,
  PANEL_STORAGE_KEY,
  type AgendaView,
  type PanelMode,
} from '@/lib/account/schema'
import { formStatus, type FormBinding } from './FormStatus'

// Preferência deste aparelho. Sem armazenamento (janela privativa, bloqueio), vale só até
// recarregar a página.
const listeners = new Set<() => void>()
let memory: PanelMode | null = null

function readPanel(): PanelMode {
  if (memory) return memory
  try {
    const stored = window.localStorage.getItem(PANEL_STORAGE_KEY) as PanelMode
    return PANEL_MODES.includes(stored) ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

function writePanel(mode: PanelMode) {
  memory = mode
  try {
    window.localStorage.setItem(PANEL_STORAGE_KEY, mode)
  } catch {
    // Só deixa de ser lembrado.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function PreferencesTab({ form, view: saved }: { form: FormBinding; view: AgendaView }) {
  const t = useTranslations('myProfile')
  const id = useId()
  const [view, setView] = useState(saved)
  const panel = useSyncExternalStore(subscribe, readPanel, () => 'auto' as const)

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t('preferences.note')}</p>
      <form
        id={form.id}
        action={form.action}
        onSubmit={keepValues(form.action)}
        className="flex flex-col gap-4"
      >
        {formStatus(form, t)}
        <Card className="gap-3 px-5 max-tab:px-3.5">
          <h2 className="text-[1.1em] font-semibold">{t('preferences.account')}</h2>
          <div className="flex max-w-sm flex-col gap-1.5">
            <Label htmlFor={`${id}-view`}>{t('preferences.view')}</Label>
            <NativeSelect
              id={`${id}-view`}
              name="agendaDefaultView"
              value={view}
              onChange={(e) => setView(e.target.value as AgendaView)}
            >
              {AGENDA_VIEWS.map((v) => (
                <NativeSelectOption key={v} value={v}>
                  {t(`preferences.views.${v}`)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">{t('preferences.viewHint')}</p>
          </div>
        </Card>
      </form>
      <Card className="gap-3 px-5 max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold">{t('preferences.device')}</h2>
        <div className="flex max-w-sm flex-col gap-1.5">
          <Label htmlFor={`${id}-panel`}>{t('preferences.panel')}</Label>
          <NativeSelect
            id={`${id}-panel`}
            value={panel}
            onChange={(e) => writePanel(e.target.value as PanelMode)}
          >
            {PANEL_MODES.map((mode) => (
              <NativeSelectOption key={mode} value={mode}>
                {t(`preferences.panels.${mode}`)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <p className="text-xs text-muted-foreground">{t('preferences.panelHint')}</p>
        </div>
      </Card>
    </div>
  )
}
