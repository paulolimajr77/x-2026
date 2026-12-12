'use client'
// Uma chave de um provedor, na clínica e na plataforma. Depois de salva só o final aparece.
import { useLocale, useTranslations } from 'next-intl'
import { useActionState, useId, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AI_PROVIDER_COUNTRY, type AiActionResult, type AiProvider } from '@/lib/ai/catalog'

export type SavedKey = { last4: string; baseUrl: string | null; enabled?: boolean }

export function ProviderKey({
  provider,
  saved,
  askTerms = false,
  testedText,
  note,
  save,
  test,
  remove,
  toggle,
}: {
  provider: AiProvider
  saved: SavedKey | null
  /** Chave nova da clínica pede o aceite do aviso de contrato. */
  askTerms?: boolean
  testedText: string
  note?: React.ReactNode
  save: (prev: null, fd: FormData) => Promise<AiActionResult>
  test: () => Promise<AiActionResult>
  remove: () => Promise<AiActionResult>
  toggle?: (enabled: boolean) => Promise<AiActionResult>
}) {
  const t = useTranslations('aiSettings')
  const tc = useTranslations('confirmations')
  const locale = useLocale()
  const id = useId()
  const [replacing, setReplacing] = useState(false)
  const [result, setResult] = useState<{ error?: string; tested?: boolean }>({})
  const [confirming, setConfirming] = useState<'aiKeyOff' | 'aiKeyDelete' | null>(null)
  const [busy, startTransition] = useTransition()
  const [, dispatch, saving] = useActionState(async (_: null, fd: FormData) => {
    setResult({})
    const answer = await save(null, fd)
    if (answer.ok) setReplacing(false)
    else setResult({ error: answer.error })
    return null
  }, null)
  const pending = busy || saving

  const run = (call: () => Promise<AiActionResult>, tested = false) => {
    setResult({})
    startTransition(async () => {
      const answer = await call()
      setResult(answer.ok ? { tested } : { error: answer.error })
    })
  }

  const name = t(`providers.${provider}`)
  const code = AI_PROVIDER_COUNTRY[provider]
  const country = code
    ? (new Intl.DisplayNames(locale, { type: 'region' }).of(code) ?? code)
    : t('countryUndeclared')
  const showInput = !saved || replacing

  return (
    <section
      aria-labelledby={`${id}-name`}
      data-testid={`ai-key-${provider}`}
      className="flex min-w-0 flex-col gap-2.5 rounded-xl border p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-name`} className="font-semibold break-words">
          {name}
        </h3>
        {saved?.enabled === undefined ? null : (
          <Badge variant={saved.enabled ? 'ok' : 'neutral'}>
            {t(saved.enabled ? 'on' : 'off')}
          </Badge>
        )}
      </div>
      <p data-testid="ai-key-country" className="text-xs text-muted-foreground">
        {t('destination', { country })}
      </p>
      {note}
      {result.error ? (
        <Alert variant="danger" data-testid="ai-key-error">
          {t(`errors.${result.error}` as never)}
        </Alert>
      ) : null}
      {result.tested ? (
        <Alert variant="ok" role="status" data-testid="ai-key-tested">
          {testedText}
        </Alert>
      ) : null}

      <form action={dispatch} onSubmit={keepValues(dispatch)} className="flex flex-col gap-2.5">
        <input type="hidden" name="provider" value={provider} />
        {provider === 'custom' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-url`}>{t('baseUrl')}</Label>
            <Input
              id={`${id}-url`}
              type="url"
              name="baseUrl"
              placeholder="https://"
              defaultValue={saved?.baseUrl ?? ''}
              data-testid="ai-key-base-url"
            />
          </div>
        ) : null}
        {showInput ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-key`}>{t('apiKey')}</Label>
            <Input
              id={`${id}-key`}
              type="password"
              name="apiKey"
              autoComplete="off"
              placeholder={t('apiKeyPlaceholder')}
              data-testid="ai-key-input"
            />
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <span className="text-sm font-medium">{t('apiKey')}</span>
            <span
              data-testid="ai-key-last4"
              className="flex min-h-10 w-full items-center rounded-lg border bg-muted px-3 font-mono"
            >
              {`••••${saved.last4}`}
            </span>
          </div>
        )}
        {askTerms && !saved ? (
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="terms"
              className="mt-0.5 size-5 flex-none accent-primary"
              data-testid="ai-key-terms"
            />
            <span>{t('terms')}</span>
          </label>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {showInput || provider === 'custom' ? (
            <Button type="submit" disabled={pending} data-testid="ai-key-save">
              {t('save')}
            </Button>
          ) : null}
          {saved ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setReplacing(!replacing)}
              data-testid={replacing ? undefined : 'ai-key-replace'}
            >
              {t(replacing ? 'keepKey' : 'replaceKey')}
            </Button>
          ) : null}
        </div>
      </form>

      {saved ? (
        <div className="flex flex-wrap gap-2 border-t pt-2.5">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => run(test, true)}
            data-testid="ai-key-test"
          >
            {t('test')}
          </Button>
          {toggle ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              // só desligar pede confirmação (ligar de volta não tira nada)
              onClick={() => (saved.enabled ? setConfirming('aiKeyOff') : run(() => toggle(true)))}
              data-testid="ai-key-toggle"
            >
              {t(saved.enabled ? 'turnOff' : 'turnOn')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => setConfirming('aiKeyDelete')}
            data-testid="ai-key-delete"
          >
            {t('delete')}
          </Button>
        </div>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={tc(`${confirming}.title`)}
          description={tc(`${confirming}.text`, { name })}
          confirmLabel={tc(`${confirming}.yes`)}
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null)
            if (confirming === 'aiKeyDelete') run(remove)
            else if (toggle) run(() => toggle(false))
          }}
        />
      ) : null}
    </section>
  )
}
