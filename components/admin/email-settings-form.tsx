'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useState, useTransition } from 'react'
import { saveEmailSettings, sendTestEmail, type EmailFormState } from '@/lib/email/actions'

const INITIAL: EmailFormState = { status: 'idle' }
const input = 'rounded-md border bg-background px-3 py-2'

export function EmailSettingsForm({
  initial,
}: {
  initial: { last4: string | null; fromEmail: string; fromName: string; replyTo: string }
}) {
  const t = useTranslations('adminEmail')
  const [replacing, setReplacing] = useState(initial.last4 === null)
  const [state, action, pending] = useActionState(async (prev: EmailFormState, fd: FormData) => {
    const result = await saveEmailSettings(prev, fd)
    // Chave gravada: volta a mostrar só o final dela.
    if (result.status === 'saved') setReplacing(false)
    return result
  }, INITIAL)
  const [testState, setTestState] = useState<EmailFormState>(INITIAL)
  const [testing, startTest] = useTransition()

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <form action={action} className="flex flex-col gap-4" data-testid="email-form">
        <label className="flex flex-col gap-1 text-sm">
          {t('provider')}
          <select name="provider" disabled className={input} defaultValue="resend">
            <option value="resend">{t('providerResend')}</option>
          </select>
        </label>

        <div className="flex flex-col gap-1 text-sm">
          <span>{t('apiKey')}</span>
          {replacing ? (
            <div className="flex gap-2">
              <input
                type="password"
                name="apiKey"
                autoComplete="off"
                placeholder={t('apiKeyPlaceholder')}
                aria-label={t('apiKey')}
                className={`${input} flex-1`}
                data-testid="email-api-key"
              />
              {initial.last4 ? (
                <button
                  type="button"
                  onClick={() => setReplacing(false)}
                  className="rounded-md border px-3 py-2"
                >
                  {t('apiKeyCancel')}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <span data-testid="email-key-last4" className="font-mono">
                {`••••${initial.last4}`}
              </span>
              <button
                type="button"
                onClick={() => setReplacing(true)}
                className="rounded-md border px-3 py-1"
              >
                {t('apiKeyReplace')}
              </button>
            </div>
          )}
        </div>

        <label className="flex flex-col gap-1 text-sm">
          {t('fromEmail')}
          <input
            type="email"
            name="fromEmail"
            required
            defaultValue={initial.fromEmail}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('fromName')}
          <input type="text" name="fromName" defaultValue={initial.fromName} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('replyTo')}
          <input type="email" name="replyTo" defaultValue={initial.replyTo} className={input} />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            {t('save')}
          </button>
          {state.status === 'saved' ? (
            <p role="status" data-testid="email-saved" className="text-sm">
              {t('saved')}
            </p>
          ) : null}
          {state.status === 'error' && state.error ? (
            <p role="alert" data-testid="email-error" className="text-sm text-destructive">
              {t(`errors.${state.error}`)}
            </p>
          ) : null}
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <button
          type="button"
          disabled={testing}
          onClick={() => startTest(async () => setTestState(await sendTestEmail()))}
          className="rounded-md border px-4 py-2 text-sm disabled:opacity-50"
          data-testid="email-send-test"
        >
          {t('sendTest')}
        </button>
        {testState.status === 'tested' ? (
          <p role="status" data-testid="email-tested" className="text-sm">
            {t('testSent')}
          </p>
        ) : null}
        {testState.status === 'error' && testState.error ? (
          <p role="alert" data-testid="email-test-error" className="text-sm text-destructive">
            {t(`errors.${testState.error}`)}
          </p>
        ) : null}
      </div>
    </div>
  )
}
