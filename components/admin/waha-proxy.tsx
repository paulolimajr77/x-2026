'use client'
// Proxy de saída na plataforma: o do número e o padrão do servidor usam o mesmo bloco.
import { useTranslations } from 'next-intl'
import { useId, useRef, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { HelpTip } from '@/components/ui/help-tip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { saveWahaProxy, testWahaProxy, type ProxyTestResult } from '@/lib/admin/waha-actions'

export type ProxyView = {
  scheme: string
  server: string
  username: string
  hasPassword: boolean
  updatedAt: string
}

type Props = { target: 'channel' | 'server'; id: string; name: string; proxy: ProxyView | null }

export function ProxyBlock({ target, id, name, proxy }: Props) {
  const t = useTranslations('adminWaha.proxy')
  const [editing, setEditing] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={`proxy-${target}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold break-words">{name}</p>
          <p className="text-xs break-all text-muted-foreground">
            {proxy ? `${proxy.scheme}://${proxy.server}` : t('none')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-desk:min-h-11"
          aria-expanded={editing}
          aria-label={t(editing ? 'closeOf' : 'editOf', { name })}
          onClick={() => setEditing((on) => !on)}
        >
          {t(editing ? 'close' : 'edit')}
        </Button>
      </div>
      {editing ? (
        <ProxyForm
          key={proxy?.updatedAt}
          target={target}
          id={id}
          name={name}
          proxy={proxy}
          onSaved={() => setEditing(false)}
        />
      ) : null}
    </div>
  )
}

function ProxyForm({ target, id, name, proxy, onSaved }: Props & { onSaved: () => void }) {
  const t = useTranslations('adminWaha.proxy')
  const te = useTranslations('adminWaha.errors')
  const tc = useTranslations('confirmations.proxyRemove')
  const uid = useId()
  const form = useRef<HTMLFormElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [tested, setTested] = useState<ProxyTestResult | null>(null)
  const [removing, setRemoving] = useState(false)
  const [pending, startTransition] = useTransition()

  const send = (fd: FormData) => {
    setRemoving(false)
    setError(null)
    startTransition(async () => {
      const result = await saveWahaProxy(null, fd)
      if (result.ok) onSaved()
      else setError(result.error ?? 'generic')
    })
  }
  // Apagar o endereço remove o proxy: pergunta antes.
  const submit = (fd: FormData) => {
    if (proxy && !String(fd.get('server')).trim()) return setRemoving(true)
    send(fd)
  }
  const current = () => new FormData(form.current ?? undefined)
  const test = () => {
    setTested(null)
    setError(null)
    const fd = current()
    startTransition(async () => setTested(await testWahaProxy(null, fd)))
  }

  const field = (
    key: 'scheme' | 'server' | 'username' | 'password',
    control: (fieldId: string) => React.ReactNode,
  ) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center gap-1">
        <Label htmlFor={`${uid}-${key}`}>{t(`${key}.label`)}</Label>
        <HelpTip label={t(`${key}.label`)}>{t(`${key}.help`)}</HelpTip>
      </div>
      {control(`${uid}-${key}`)}
    </div>
  )
  const text = (
    key: 'server' | 'username' | 'password',
    props: React.ComponentProps<typeof Input>,
  ) =>
    field(key, (fieldId) => (
      <Input id={fieldId} name={key} autoComplete="off" data-testid={`proxy-${key}`} {...props} />
    ))

  return (
    <form
      ref={form}
      className="flex min-w-0 flex-col gap-3 rounded-xl border p-3"
      onSubmit={keepValues(submit)}
    >
      <input type="hidden" name="target" value={target} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected" value={proxy?.updatedAt ?? ''} />
      <input type="hidden" name="hasPassword" value={String(proxy?.hasPassword ?? false)} />
      <div className="grid items-start gap-3 tab:grid-cols-2">
        {field('scheme', (fieldId) => (
          <NativeSelect id={fieldId} name="scheme" defaultValue={proxy?.scheme ?? 'http'}>
            {['http', 'https', 'socks5'].map((s) => (
              <NativeSelectOption key={s} value={s}>
                {s}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ))}
        {text('server', {
          maxLength: 200,
          defaultValue: proxy?.server ?? '',
          placeholder: 'proxy.example.com:3128',
        })}
        {text('username', { maxLength: 200, defaultValue: proxy?.username ?? '' })}
        {text('password', {
          type: 'password',
          maxLength: 200,
          placeholder: proxy?.hasPassword ? t('keepPassword') : '',
        })}
      </div>
      <p className="text-xs text-muted-foreground">{t('connectedWarning')}</p>
      {error ? <Alert variant="danger">{te(error as never)}</Alert> : null}
      {tested ? (
        <Alert variant={tested.ok ? 'ok' : 'danger'} data-testid="proxy-test-result">
          {tested.ok
            ? t('testOk', {
                direct: tested.directIp,
                ip: tested.ip,
                city: tested.city ?? t('unknownCity'),
              })
            : te(tested.error as never)}
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={test}>
          {t('test')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('save')}
        </Button>
      </div>
      {removing ? (
        <ConfirmDialog
          title={tc('title')}
          description={tc('text', { name })}
          confirmLabel={tc('yes')}
          onConfirm={() => send(current())}
          onClose={() => setRemoving(false)}
        />
      ) : null}
    </form>
  )
}

export function ChannelProxies({
  channels,
}: {
  channels: { id: string; name: string; proxy: ProxyView | null }[]
}) {
  const t = useTranslations('adminWaha.proxy')
  return (
    <Card className="min-w-0" data-testid="channel-proxies">
      <CardContent className="flex flex-col gap-3 text-sm">
        <h2 className="text-[1.1em] font-semibold">{t('perNumber')}</h2>
        <p className="text-muted-foreground">{t('perNumberText')}</p>
        <p className="text-muted-foreground">{t('connectedWarning')}</p>
        {channels.length === 0 ? <p>{t('noNumbers')}</p> : null}
        {channels.map((c) => (
          <div key={c.id} className="border-t pt-3">
            <ProxyBlock target="channel" {...c} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
