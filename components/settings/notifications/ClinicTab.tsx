'use client'
// "Da clínica": o que o aviso do navegador mostra fora do app, a cor do canal e o som de "Aguarda
// uma pessoa". Só quem edita as configurações da clínica chega aqui (a página, a ação e o banco
// conferem de novo). "Nome e texto" pede confirmação: pode mostrar dado de saúde numa tela bloqueada.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { HelpTip } from '@/components/ui/help-tip'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import {
  LOCK_SCREEN_MODES,
  parseLockScreen,
  type LockScreenMode,
} from '@/lib/notifications/lock-screen'
import { saveNoticeSettings } from '@/lib/notifications/actions'
import type { NoticeOptions } from './NotificationSettingsView'
import { SoundField } from './SoundField'

export function ClinicTab({ options }: { options: NoticeOptions }) {
  const t = useTranslations('noticeSettings')
  const clinic = useRenderedClinic()
  const colorId = useId()
  const [lock, setLock] = useState<LockScreenMode>(options.lockScreen)
  const [asking, setAsking] = useState(false)
  const [color, setColor] = useState(options.channelColor)
  const [result, setResult] = useState<{ error: string | null } | null>(null)
  const [pending, startTransition] = useTransition()

  const pick = (value: string) => {
    const mode = parseLockScreen(value)
    setResult(null)
    if (mode === 'name_and_text' && lock !== mode) setAsking(true)
    else setLock(mode)
  }

  const save = () => {
    setResult(null)
    startTransition(async () => {
      const res = await saveNoticeSettings(clinic, lock, color).catch(() => null)
      setResult({ error: res?.ok ? null : (res?.error ?? 'generic') })
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-muted-foreground">{t('clinicIntro')}</p>
      <Card className="max-w-3xl min-w-0" data-testid="notice-clinic">
        <CardContent className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 flex items-center gap-1.5 font-medium text-ink">
              {t('lock.label')}
              <HelpTip label={t('lock.label')}>{t('lock.help')}</HelpTip>
            </legend>
            <RadioGroup value={lock} onValueChange={pick} aria-label={t('lock.label')}>
              {LOCK_SCREEN_MODES.map((mode) => (
                <label
                  key={mode}
                  htmlFor={`lock-${mode}`}
                  className="flex items-start gap-3 rounded-lg border p-3 max-desk:min-h-11"
                >
                  <RadioGroupItem value={mode} id={`lock-${mode}`} data-testid={`lock-${mode}`} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium text-ink">{t(`lock.options.${mode}.label`)}</span>
                    <span className="text-sm text-muted-foreground">
                      {t(`lock.options.${mode}.example`)}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>

          <div className="flex items-start gap-3">
            <Switch
              id={colorId}
              data-testid="color-switch"
              checked={color}
              onCheckedChange={(value) => {
                setColor(value)
                setResult(null)
              }}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex items-center gap-1.5">
                <label htmlFor={colorId} className="font-medium text-ink">
                  {t('color.label')}
                </label>
                <HelpTip label={t('color.label')}>{t('color.help')}</HelpTip>
              </span>
              <span className="text-sm text-muted-foreground">{t('color.example')}</span>
            </div>
          </div>

          {result?.error ? (
            <Alert variant="danger">{t(`errors.${result.error}` as never)}</Alert>
          ) : result ? (
            <Alert variant="ok" role="status">
              {t('saved')}
            </Alert>
          ) : null}
          <div>
            <Button type="button" data-testid="notice-save" disabled={pending} onClick={save}>
              {t('save')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <SoundField initialSoundId={options.soundId} />

      {asking ? (
        <ConfirmDialog
          title={t('lock.confirm.title')}
          description={t('lock.confirm.description')}
          confirmLabel={t('lock.confirm.action')}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setLock('name_and_text')
            setAsking(false)
          }}
        />
      ) : null}
    </div>
  )
}
