'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useRef } from 'react'
import { TestResult, useConnectionTest } from '@/components/admin/waha-connection-test'
import type { ServerView } from '@/components/admin/waha-server-card'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveWahaServer } from '@/lib/admin/waha-actions'

const DEFAULT_MAX = 20

export function ServerForm({
  server,
  defaults,
  onSaved,
  onCancel,
}: {
  server: ServerView | null
  defaults: { name: string; baseUrl: string }
  onSaved: () => void
  onCancel: () => void
}) {
  const t = useTranslations('adminWaha')
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const connection = useConnectionTest()
  const [error, action, pending] = useActionState(async (_: string | null, fd: FormData) => {
    const result = await saveWahaServer(null, fd)
    if (result.ok) onSaved()
    return result.ok ? null : (result.error ?? 'generic')
  }, null)

  const test = () => {
    if (!form.current) return
    const fd = new FormData(form.current)
    // Sem chave digitada o teste usa o endereço gravado: com endereço novo, pede a chave.
    if (server && !fd.get('apiKey') && fd.get('baseUrl') !== server.baseUrl) {
      connection.fail('keyRequired')
      return
    }
    connection.run(fd)
  }

  const field = (
    name: 'name' | 'baseUrl' | 'apiKey' | 'maxSessions',
    testId: string,
    props: React.ComponentProps<typeof Input>,
  ) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`${id}-${name}`}>{t(name)}</Label>
      <Input
        id={`${id}-${name}`}
        name={name}
        data-testid={testId}
        aria-describedby={`${id}-${name}-hint`}
        {...props}
      />
      <p id={`${id}-${name}-hint`} className="text-xs text-muted-foreground">
        {t(`${name}Hint`)}
        {name === 'apiKey' && server ? ` ${t('keepKey')}` : null}
      </p>
    </div>
  )
  const check = (name: 'enabled' | 'signs', checked: boolean, testId?: string) => (
    <div className="flex min-w-0 flex-col">
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          name={name}
          defaultChecked={checked}
          className="size-5 flex-none accent-primary"
          aria-describedby={`${id}-${name}-hint`}
          data-testid={testId}
        />
        <span>{t(name)}</span>
      </label>
      <p id={`${id}-${name}-hint`} className="text-xs text-muted-foreground">
        {t(`${name}Hint`)}
      </p>
    </div>
  )

  return (
    <Card className="min-w-0">
      <CardContent>
        <form
          ref={form}
          action={action}
          onSubmit={keepValues(action)}
          className="flex flex-col gap-3.5"
        >
          <h2 className="text-[1.1em] font-semibold">{t(server ? 'editTitle' : 'newTitle')}</h2>
          {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
          <input type="hidden" name="id" value={server?.id ?? ''} />
          <div className="grid items-start gap-3.5 tab:grid-cols-2">
            {field('name', 'waha-server-name', {
              required: true,
              maxLength: 80,
              autoFocus: true,
              defaultValue: server?.name ?? defaults.name,
            })}
            {field('baseUrl', 'waha-server-url', {
              type: 'url',
              required: true,
              maxLength: 200,
              defaultValue: server?.baseUrl ?? defaults.baseUrl,
            })}
            {field('apiKey', 'waha-server-key', {
              type: 'password',
              autoComplete: 'off',
              required: !server,
            })}
            {field('maxSessions', 'waha-server-max', {
              type: 'number',
              required: true,
              min: 1,
              max: 500,
              defaultValue: server?.maxSessions ?? DEFAULT_MAX,
            })}
          </div>
          {/* Num servidor salvo, os dois são pelo interruptor do cartão, que pede confirmação. */}
          {server ? (
            <>
              {server.enabled && <input type="hidden" name="enabled" value="on" />}
              {server.signs && <input type="hidden" name="signs" value="on" />}
            </>
          ) : (
            <>
              {check('enabled', true)}
              {check('signs', false, 'waha-server-signs')}
            </>
          )}
          <TestResult {...connection} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              disabled={connection.testing}
              onClick={test}
              data-testid="waha-test"
            >
              {t('test')}
            </Button>
            <Button type="button" variant="outline" onClick={onCancel}>
              {t('cancelEdit')}
            </Button>
            <Button type="submit" disabled={pending} data-testid="waha-server-save">
              {t('save')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
