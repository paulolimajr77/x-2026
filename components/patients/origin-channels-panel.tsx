'use client'
// "Gerenciar canais de origem" (doc 12 §16c): os 8 padrões e os da clínica; abre por cima do
// cadastro. Canal próprio se arquiva (some das escolhas novas), nunca se apaga.
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { addLeadChannel, setLeadChannelArchived } from '@/lib/patients/actions'
import {
  INITIAL_LIST_STATE,
  LIST_NAME_MAX,
  type LeadChannel,
  type ListFormState,
} from '@/lib/patients/schema'

function NewChannel({ onClose }: { onClose: () => void }) {
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  const id = useId()
  const [state, action, pending] = useActionState<ListFormState, FormData>(async (prev, form) => {
    const result = await addLeadChannel(clinic, prev, form)
    if (result.ok) onClose()
    return result
  }, INITIAL_LIST_STATE)
  return (
    <form
      action={action}
      onSubmit={keepValues(action)}
      noValidate
      className="flex flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <Field>
        <FieldLabel htmlFor={id}>{t('channels.name')}</FieldLabel>
        <Input id={id} name="name" maxLength={LIST_NAME_MAX} autoFocus />
      </Field>
      {state.error ? <Alert variant="danger">{t(`errors.${state.error}` as never)}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('channels.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('channels.save')}
        </Button>
      </div>
    </form>
  )
}

export function OriginChannelsPanel({
  channels,
  onClose,
}: {
  channels: LeadChannel[]
  onClose: () => void
}) {
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [confirming, setConfirming] = useState<{ channel: LeadChannel; archived: boolean } | null>(
    null,
  )
  const tc = useTranslations('confirmations')

  const setArchived = (id: string, archived: boolean) =>
    startTransition(async () => {
      const result = await setLeadChannelArchived(clinic, id, archived)
      setError(result.error)
    })

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('channels.title')}
      subtitle={t('channels.subtitle')}
      actionLabel={t('channels.new')}
      onAction={() => setAdding(true)}
      actionDisabled={adding}
    >
      <div className="flex flex-col gap-3" data-testid="channels-panel">
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        {adding ? <NewChannel onClose={() => setAdding(false)} /> : null}
        {confirming ? (
          <ConfirmDialog
            testId="channel-confirm"
            title={confirming.archived ? tc('channelArchive.title') : tc('channelRestore.title')}
            description={tc(confirming.archived ? 'channelArchive.text' : 'channelRestore.text', {
              name: confirming.channel.name ?? '',
            })}
            confirmLabel={confirming.archived ? tc('channelArchive.yes') : tc('channelRestore.yes')}
            pending={pending}
            onClose={() => setConfirming(null)}
            onConfirm={() => {
              setArchived(confirming.channel.id, confirming.archived)
              setConfirming(null)
            }}
          />
        ) : null}
        <ul aria-label={t('channels.list')} className="flex flex-col gap-2">
          {channels.map((c) => (
            <li
              key={c.id}
              className="flex min-h-14 flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-1.5"
            >
              <span className="min-w-0 font-semibold break-words">
                {c.default_key ? t(`channels.keys.${c.default_key}`) : c.name}
              </span>
              {c.default_key ? (
                <Badge variant="neutral">{t('channels.default')}</Badge>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  {c.archived_at ? <Badge variant="neutral">{t('channels.archived')}</Badge> : null}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      c.archived_at
                        ? setConfirming({ channel: c, archived: false })
                        : setConfirming({ channel: c, archived: true })
                    }
                  >
                    {c.archived_at ? t('channels.restore') : t('channels.archive')}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </SidePanel>
  )
}
