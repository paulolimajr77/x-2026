'use client'
import { unstable_rethrow } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Switch } from '@/components/ui/switch'
import { setModule } from '@/lib/admin/actions'

/**
 * Interruptor de módulo da clínica: ligar grava na hora; desligar pede confirmação antes
 * (regra de inativação). O interruptor muda já e volta ao valor anterior se a gravação falhar.
 * Para o leitor de tela é uma caixa de marcar.
 */
export function ModuleToggle({
  orgId,
  moduleKey,
  enabled,
  label,
}: {
  orgId: string
  moduleKey: string
  enabled: boolean
  label: string
}) {
  const t = useTranslations('admin.detail')
  const te = useTranslations('admin.errors')
  const [on, setOn] = useState(enabled)
  const [saved, setSaved] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()

  const save = (next: boolean) => {
    setOn(next)
    setSaved(null)
    setError(null)
    startTransition(async () => {
      try {
        const fd = new FormData()
        if (next) fd.set('enabled', 'on')
        const result = await setModule(orgId, moduleKey, fd)
        if (result.error) {
          setOn(!next)
          setError(result.error)
        } else setSaved(next)
      } catch (e) {
        unstable_rethrow(e)
        setOn(!next)
        setError('notSaved')
      }
      setConfirming(false)
    })
  }

  return (
    <>
      <label className="flex min-h-11 min-w-0 items-center justify-between gap-3">
        <span className="min-w-0 font-bold break-words">{label}</span>
        <Switch
          role="checkbox"
          checked={on}
          disabled={pending}
          onCheckedChange={(next) => (next ? save(true) : setConfirming(true))}
        />
      </label>
      <p role="status" className="text-xs text-muted-foreground empty:hidden">
        {saved === null ? '' : saved ? t('moduleOn') : t('moduleOff')}
      </p>
      {error ? (
        <Alert variant="danger" className="w-full" data-testid="admin-error">
          {te(error as 'generic')}
        </Alert>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          testId="module-off-confirm"
          title={t('moduleOffTitle', { name: label })}
          description={t('moduleOffText')}
          confirmLabel={t('moduleOffYes')}
          pending={pending}
          onClose={() => setConfirming(false)}
          onConfirm={() => save(false)}
        />
      ) : null}
    </>
  )
}
