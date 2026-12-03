'use client'
import { Send } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { saveEmailSettings, sendTestEmail, type EmailFormState } from '@/lib/email/actions'

const INITIAL: EmailFormState = { status: 'idle' }

export function EmailSettingsForm({
  initial,
}: {
  initial: { last4: string | null; fromEmail: string; fromName: string; replyTo: string }
}) {
  const t = useTranslations('adminEmail')
  const tAdmin = useTranslations('admin')
  const formId = useId()
  const [replacing, setReplacing] = useState(initial.last4 === null)
  const [state, action, pending] = useActionState(async (prev: EmailFormState, fd: FormData) => {
    const result = await saveEmailSettings(prev, fd)
    // Chave gravada: volta a mostrar só o final dela.
    if (result.status === 'saved') setReplacing(false)
    return result
  }, INITIAL)
  const [testState, setTestState] = useState<EmailFormState>(INITIAL)
  const [testing, startTest] = useTransition()

  const field = (
    name: 'fromEmail' | 'fromName' | 'replyTo',
    type: 'email' | 'text',
    required = false,
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${formId}-${name}`}>{t(name)}</Label>
      <Input
        id={`${formId}-${name}`}
        type={type}
        name={name}
        required={required}
        defaultValue={initial[name]}
      />
    </div>
  )

  return (
    <>
      <PageHeader
        breadcrumb={`${tAdmin('platform')} / ${t('group')}`}
        title={t('title')}
        subtitle={t('description')}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={testing}
              onClick={() => startTest(async () => setTestState(await sendTestEmail()))}
              data-testid="email-send-test"
            >
              <Send aria-hidden="true" />
              {t('sendTest')}
            </Button>
            <Button type="submit" form={formId} disabled={pending}>
              {t('save')}
            </Button>
          </>
        }
      />

      {state.status === 'saved' ? (
        <Alert variant="ok" role="status" className="mb-4" data-testid="email-saved">
          {t('saved')}
        </Alert>
      ) : null}
      {state.status === 'error' && state.error ? (
        <Alert variant="danger" className="mb-4" data-testid="email-error">
          {t(`errors.${state.error}`)}
        </Alert>
      ) : null}

      <form
        id={formId}
        action={action}
        onSubmit={keepValues(action)}
        className="grid items-start gap-4 desk:grid-cols-2"
        data-testid="email-form"
      >
        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-3.5">
            <h2 className="text-[1.1em] font-semibold">{t('provider')}</h2>
            <NativeSelect name="provider" disabled aria-label={t('provider')} defaultValue="resend">
              <NativeSelectOption value="resend">{t('providerResend')}</NativeSelectOption>
            </NativeSelect>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('apiKey')}</span>
              {replacing ? (
                <div className="flex flex-wrap gap-2">
                  <Input
                    type="password"
                    name="apiKey"
                    autoComplete="off"
                    placeholder={t('apiKeyPlaceholder')}
                    aria-label={t('apiKey')}
                    className="min-w-0 flex-1 basis-48"
                    data-testid="email-api-key"
                  />
                  {initial.last4 ? (
                    <Button type="button" variant="outline" onClick={() => setReplacing(false)}>
                      {t('apiKeyCancel')}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="flex flex-col items-start gap-2">
                  <span
                    data-testid="email-key-last4"
                    className="flex min-h-10 w-full items-center rounded-lg border bg-muted px-3 font-mono"
                  >
                    {`••••${initial.last4}`}
                  </span>
                  <Button type="button" variant="outline" onClick={() => setReplacing(true)}>
                    {t('apiKeyReplace')}
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-3.5">
            <h2 className="text-[1.1em] font-semibold">{t('sender')}</h2>
            {field('fromEmail', 'email', true)}
            {field('fromName', 'text')}
            {field('replyTo', 'email')}
          </CardContent>
        </Card>
      </form>

      {testState.status === 'tested' || (testState.status === 'error' && testState.error) ? (
        <Card className="mt-4">
          <CardContent className="flex flex-col gap-3">
            <h2 className="text-[1.1em] font-semibold">{t('lastTest')}</h2>
            {testState.status === 'tested' ? (
              <Alert variant="ok" role="status" data-testid="email-tested">
                {t('testSent')}
              </Alert>
            ) : (
              <Alert variant="danger" data-testid="email-test-error">
                {t(`errors.${testState.error!}`)}
              </Alert>
            )}
          </CardContent>
        </Card>
      ) : null}

      <p className="mt-4 text-xs text-muted-foreground">{t('envHint')}</p>
    </>
  )
}
