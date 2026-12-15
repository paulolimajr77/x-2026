'use client'
// Para que serve, exemplo e padrão à vista em cada campo.
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { saveServiceSettings } from '@/lib/inbox/actions'

export function ServiceSettingsCard({ sign, waitMinutes }: { sign: boolean; waitMinutes: number }) {
  const t = useTranslations('serviceSettings')
  const clinic = useRenderedClinic()
  const signId = useId()
  const waitId = useId()
  const [signed, setSigned] = useState(sign)
  const [wait, setWait] = useState(String(waitMinutes))
  const [result, setResult] = useState<{ error: string | null } | null>(null)
  const [pending, startTransition] = useTransition()

  const save = () => {
    setResult(null)
    startTransition(async () => {
      const minutes = wait.trim() === '' ? Number.NaN : Number(wait)
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240) {
        return setResult({ error: 'invalid' })
      }
      const res = await saveServiceSettings(clinic, signed, minutes).catch(() => null)
      setResult({ error: res?.ok ? null : (res?.error ?? 'generic') })
    })
  }

  return (
    <Card className="max-w-2xl min-w-0" data-testid="service-settings">
      <CardContent className="flex flex-col gap-5">
        <Field orientation="horizontal" className="items-start">
          <Switch
            id={signId}
            checked={signed}
            onCheckedChange={(v) => {
              setSigned(v)
              setResult(null)
            }}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <FieldLabel htmlFor={signId}>{t('sign.label')}</FieldLabel>
            <FieldDescription>{t('sign.hint')}</FieldDescription>
            <FieldDescription>{t('sign.example')}</FieldDescription>
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor={waitId}>{t('wait.label')}</FieldLabel>
          <Input
            id={waitId}
            type="number"
            inputMode="numeric"
            min={0}
            max={240}
            step={1}
            value={wait}
            onChange={(e) => {
              setWait(e.target.value)
              setResult(null)
            }}
            className="max-w-32"
          />
          <FieldDescription>{t('wait.hint')}</FieldDescription>
        </Field>
        {result?.error ? (
          <Alert variant="danger">{t(`errors.${result.error}` as never)}</Alert>
        ) : result ? (
          <Alert variant="ok" role="status">
            {t('saved')}
          </Alert>
        ) : null}
        <div>
          <Button type="button" disabled={pending} onClick={save}>
            {t('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
