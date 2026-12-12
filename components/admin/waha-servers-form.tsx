'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { deleteWahaServer, saveWahaServer } from '@/lib/admin/waha-actions'

type ServerView = {
  id: string
  name: string
  baseUrl: string
  last4: string | null
  maxSessions: number
  usedSessions: number
  enabled: boolean
  signs: boolean
  signedCount: number
  unsignedCount: number
}

function ServerForm({
  server,
  onSaved,
  onCancel,
}: {
  server: ServerView | null
  onSaved: () => void
  onCancel: () => void
}) {
  const t = useTranslations('adminWaha')
  const id = useId()
  const [error, action, pending] = useActionState(async (_: string | null, fd: FormData) => {
    const result = await saveWahaServer(null, fd)
    if (result.ok) onSaved()
    return result.ok ? null : (result.error ?? 'generic')
  }, null)

  const field = (
    name: string,
    testId: string,
    props: React.ComponentProps<typeof Input>,
    hint?: string,
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${id}-${name}`}>{t(name as 'name')}</Label>
      <Input id={`${id}-${name}`} name={name} data-testid={testId} {...props} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
  const check = (name: string, label: string, checked: boolean, testId?: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        name={name}
        defaultChecked={checked}
        className="size-5 flex-none accent-primary"
        data-testid={testId}
      />
      <span>{label}</span>
    </label>
  )

  return (
    <Card className="min-w-0">
      <CardContent>
        <form action={action} onSubmit={keepValues(action)} className="flex flex-col gap-3.5">
          <h2 className="text-[1.1em] font-semibold">{t(server ? 'editTitle' : 'newTitle')}</h2>
          {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
          <input type="hidden" name="id" value={server?.id ?? ''} />
          {field('name', 'waha-server-name', {
            required: true,
            maxLength: 80,
            defaultValue: server?.name,
          })}
          {field('baseUrl', 'waha-server-url', {
            type: 'url',
            required: true,
            maxLength: 200,
            defaultValue: server?.baseUrl,
          })}
          {field(
            'apiKey',
            'waha-server-key',
            { type: 'password', autoComplete: 'off', required: !server },
            server ? t('keepKey') : undefined,
          )}
          {field('maxSessions', 'waha-server-max', {
            type: 'number',
            required: true,
            min: 1,
            max: 500,
            defaultValue: server?.maxSessions,
          })}
          {check('enabled', t('enabled'), server?.enabled ?? true)}
          {check('signs', t('signs'), server?.signs ?? false, 'waha-server-signs')}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending} data-testid="waha-server-save">
              {t('save')}
            </Button>
            {server ? (
              <Button type="button" variant="outline" onClick={onCancel}>
                {t('cancelEdit')}
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

export function WahaServersForm({ servers }: { servers: ServerView[] }) {
  const t = useTranslations('adminWaha')
  const tc = useTranslations('confirmations.wahaServerDelete')
  const tAdmin = useTranslations('admin')
  const [editing, setEditing] = useState<ServerView | null>(null)
  const [deleting, setDeleting] = useState<ServerView | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Depois de gravar, o formulário volta vazio.
  const [formKey, setFormKey] = useState(0)
  const [pending, startTransition] = useTransition()

  const close = () => {
    setEditing(null)
    setFormKey((k) => k + 1)
  }
  const remove = (server: ServerView) => {
    setDeleting(null)
    setError(null)
    startTransition(async () => {
      const result = await deleteWahaServer(server.id)
      if (!result.ok) setError(result.error ?? 'generic')
      else if (editing?.id === server.id) close()
    })
  }

  return (
    <>
      <PageHeader
        breadcrumb={`${tAdmin('platform')} / ${tAdmin('installation')}`}
        title={t('title')}
        subtitle={t('description')}
      />
      {error ? (
        <Alert variant="danger" className="mb-4">
          {t(`errors.${error}` as never)}
        </Alert>
      ) : null}
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          {servers.length === 0 ? <p className="text-muted-foreground">{t('empty')}</p> : null}
          {servers.map((s) => (
            <Card key={s.id} className="min-w-0" data-testid="waha-server-row">
              <CardContent className="flex flex-col gap-1.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[1.1em] font-semibold break-words">{s.name}</h2>
                  <Badge variant={s.enabled ? 'ok' : 'neutral'}>
                    {t(s.enabled ? 'on' : 'off')}
                  </Badge>
                </div>
                <p className="break-all">{s.baseUrl}</p>
                <p className="font-mono">{`••••${s.last4 ?? ''}`}</p>
                <p>{t('sessions', { used: s.usedSessions, max: s.maxSessions })}</p>
                <p>{t('webhooks', { signed: s.signedCount, unsigned: s.unsignedCount })}</p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => setEditing(s)}>
                    {t('edit')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={pending}
                    onClick={() => setDeleting(s)}
                    data-testid="waha-server-delete"
                  >
                    {t('delete')}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
        <ServerForm
          key={`${editing?.id ?? 'new'}-${formKey}`}
          server={editing}
          onSaved={close}
          onCancel={close}
        />
      </div>
      {deleting ? (
        <ConfirmDialog
          title={tc('title')}
          description={tc('text', { name: deleting.name })}
          confirmLabel={tc('yes')}
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </>
  )
}
