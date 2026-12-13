'use client'
// Provedor e modelo de um uso de IA: serve à clínica (ai-point-*) e à plataforma (ai-default-*).
import { useTranslations } from 'next-intl'
import { startTransition, useActionState, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { AiActionResult, AiProvider } from '@/lib/ai/catalog'
import type { AiPoint } from '@/lib/ai/points'

export function PointForm({
  prefix,
  point,
  providers,
  provider,
  model,
  noneLabel,
  save,
  children,
}: {
  prefix: 'ai-point' | 'ai-default'
  point: AiPoint
  providers: readonly AiProvider[]
  provider: string
  model: string
  /** Com texto: há a opção "nenhum" (valor vazio), que remove o padrão. */
  noneLabel?: string
  save: (prev: null, fd: FormData) => Promise<AiActionResult>
  /** Botões a mais, ao lado de salvar. */
  children?: React.ReactNode
}) {
  const t = useTranslations('aiSettings')
  const tConfirm = useTranslations('confirmations.aiDefaultRemove')
  const id = useId()
  const [removing, setRemoving] = useState<FormData | null>(null)
  const [result, dispatch, pending] = useActionState(
    (_: AiActionResult | null, fd: FormData) => save(null, fd),
    null,
  )

  return (
    <form
      action={dispatch}
      // "Sem padrão" apaga o que está gravado: só depois de confirmar.
      onSubmit={keepValues((data) =>
        provider && data.get('provider') === '' ? setRemoving(data) : dispatch(data),
      )}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="point" value={point} />
      {/* Valor gravado mudou (salvo ou voltou ao padrão): os campos recomeçam. */}
      <div key={`${provider}:${model}`} className="grid gap-2.5 tab:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-provider`}>{t('pointProvider')}</Label>
          <NativeSelect
            id={`${id}-provider`}
            name="provider"
            defaultValue={provider || (noneLabel ? '' : providers[0])}
            data-testid={`${prefix}-provider`}
          >
            {noneLabel ? <NativeSelectOption value="">{noneLabel}</NativeSelectOption> : null}
            {providers.map((p) => (
              <NativeSelectOption key={p} value={p}>
                {t(`providers.${p}`)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-model`}>{t('pointModel')}</Label>
          <Input
            id={`${id}-model`}
            name="model"
            autoComplete="off"
            maxLength={120}
            defaultValue={model}
            data-testid={`${prefix}-model`}
          />
        </div>
      </div>
      {result && !result.ok ? (
        <Alert variant="danger">{t(`errors.${result.error}` as never)}</Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending} data-testid={`${prefix}-save`}>
          {t('save')}
        </Button>
        {children}
        {result?.ok && !pending ? (
          <span role="status" className="text-sm text-ok" data-testid={`${prefix}-saved`}>
            {t('saved')}
          </span>
        ) : null}
      </div>
      {removing ? (
        <ConfirmDialog
          title={tConfirm('title')}
          description={tConfirm('text', { point: t(`points.${point}`) })}
          confirmLabel={tConfirm('yes')}
          onConfirm={() => {
            startTransition(() => dispatch(removing))
            setRemoving(null)
          }}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </form>
  )
}
