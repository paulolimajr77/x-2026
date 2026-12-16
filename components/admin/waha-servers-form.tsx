'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ServerCard, type ServerView } from '@/components/admin/waha-server-card'
import { ServerForm } from '@/components/admin/waha-server-form'
import { ChannelProxies, type ProxyView } from '@/components/admin/waha-proxy'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { deleteWahaServer, saveWahaServer, type WahaActionResult } from '@/lib/admin/waha-actions'

type Confirming = {
  kind: 'wahaServerDelete' | 'wahaServerOff' | 'wahaServerSigns' | 'wahaServerUnsigns'
  server: ServerView
}

/** Interruptor do cartão: grava pela mesma ação, sem chave nova e com o mesmo endereço. */
function saveSwitches(server: ServerView) {
  const fd = new FormData()
  fd.set('id', server.id)
  fd.set('name', server.name)
  fd.set('baseUrl', server.baseUrl)
  fd.set('maxSessions', String(server.maxSessions))
  if (server.enabled) fd.set('enabled', 'on')
  if (server.signs) fd.set('signs', 'on')
  return saveWahaServer(null, fd)
}

export function WahaServersForm({
  servers,
  channels,
  defaultUrl,
  defaultServerUp,
}: {
  servers: ServerView[]
  channels: { id: string; name: string; proxy: ProxyView | null }[]
  defaultUrl: string
  /** Só quando não há servidor: o do endereço padrão responde? */
  defaultServerUp: boolean | null
}) {
  const t = useTranslations('adminWaha')
  const tc = useTranslations('confirmations')
  const tAdmin = useTranslations('admin')
  // 'new' = formulário de servidor novo aberto; null = fechado; senão, o id em edição.
  const [editing, setEditing] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const close = () => setEditing(null)
  const run = (work: () => Promise<WahaActionResult>, done?: () => void) => {
    setConfirming(null)
    setError(null)
    startTransition(async () => {
      const result = await work()
      if (!result.ok) setError(result.error ?? 'generic')
      else done?.()
    })
  }
  const confirm = ({ kind, server }: Confirming) => {
    if (kind === 'wahaServerOff') return run(() => saveSwitches({ ...server, enabled: false }))
    if (kind === 'wahaServerSigns') return run(() => saveSwitches({ ...server, signs: true }))
    if (kind === 'wahaServerUnsigns') return run(() => saveSwitches({ ...server, signs: false }))
    return run(
      () => deleteWahaServer(server.id),
      () => setEditing((id) => (id === server.id ? null : id)),
    )
  }
  // Sempre o servidor como está gravado AGORA: um formulário aberto não desfaz os interruptores.
  const current = servers.find((s) => s.id === editing) ?? null

  const steps = [
    ['step1', 'step1Who'],
    ['step2', 'step2Who'],
    ['step3', 'step3Who'],
  ] as const

  return (
    <>
      <PageHeader
        breadcrumb={`${tAdmin('platform')} / ${tAdmin('installation')}`}
        title={t('title')}
        subtitle={t('description')}
        actions={
          <Button type="button" onClick={() => setEditing('new')} data-testid="waha-new">
            <Plus aria-hidden="true" />
            {t('newServer')}
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="font-semibold">{t('purposeTitle')}</h2>
          <p className="max-w-3xl text-muted-foreground">{t('purpose')}</p>
        </div>
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        {servers.length === 0 ? (
          <Card data-testid="waha-steps">
            <CardContent className="flex flex-col gap-3">
              <h2 className="text-[1.1em] font-semibold">{t('stepsTitle')}</h2>
              <ol className="flex list-decimal flex-col gap-3 pl-5">
                {steps.map(([step, who]) => (
                  <li key={step} className="break-words">
                    <p className="font-semibold">{t(step)}</p>
                    <p className="text-muted-foreground">{t(who)}</p>
                    {step === 'step1' ? (
                      <p>{t(defaultServerUp ? 'step1Up' : 'step1Down')}</p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        ) : (
          <div className="grid items-start gap-4 desk:grid-cols-2">
            {servers.map((s) => (
              <ServerCard
                key={s.id}
                server={s}
                busy={pending}
                // Todo interruptor pede confirmação, menos religar o servidor.
                onToggle={({ enabled, signs }) => {
                  if (enabled) return run(() => saveSwitches({ ...s, enabled }))
                  const kind =
                    enabled === false
                      ? 'wahaServerOff'
                      : signs
                        ? 'wahaServerSigns'
                        : 'wahaServerUnsigns'
                  setConfirming({ kind, server: s })
                }}
                onEdit={() => setEditing(s.id)}
                onDelete={() => setConfirming({ kind: 'wahaServerDelete', server: s })}
              />
            ))}
          </div>
        )}
        {servers.length ? <ChannelProxies channels={channels} /> : null}
        {editing === 'new' || current ? (
          <ServerForm
            key={current ? `${current.id}-${current.enabled}-${current.signs}` : 'new'}
            server={current}
            defaults={{ name: t('defaultName', { n: servers.length + 1 }), baseUrl: defaultUrl }}
            onSaved={close}
            onCancel={close}
          />
        ) : null}
      </div>
      {confirming ? (
        <ConfirmDialog
          title={tc(`${confirming.kind}.title`)}
          description={tc(`${confirming.kind}.text`, { name: confirming.server.name })}
          confirmLabel={tc(`${confirming.kind}.yes`)}
          onConfirm={() => confirm(confirming)}
          onClose={() => setConfirming(null)}
        />
      ) : null}
    </>
  )
}
