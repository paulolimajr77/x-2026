'use client'
// Responsáveis por número (B5CanaisResponsaveis): quem recebe as conversas do canal. A lista
// guardada é a das pessoas marcadas que ainda podem receber; quem saiu some ao guardar.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { saveChannelResponsibles } from '@/lib/inbox/actions'
import type { Assignee } from '@/lib/inbox/types'

export function ResponsiblesDialog({
  channelId,
  channelName,
  selected,
  people,
  onClose,
}: {
  channelId: string
  channelName: string
  /** Guardados hoje, inclusive quem já saiu. */
  selected: string[]
  people: Assignee[]
  onClose: () => void
}) {
  const t = useTranslations('whatsappChannels.responsibles')
  const ti = useTranslations('inbox')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const [picked, setPicked] = useState(
    () => new Set(selected.filter((id) => people.some((p) => p.user_id === id))),
  )
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const save = () => {
    setError(null)
    startTransition(async () => {
      // Quem saiu com o modal aberto fica de fora (o banco recusaria a lista).
      const ids = [...picked].filter((id) => people.some((p) => p.user_id === id))
      const res = await saveChannelResponsibles(clinic, channelId, ids).catch(() => null)
      router.refresh()
      if (!res?.ok) return setError(res ? res.error : 'generic')
      onClose()
    })
  }

  return (
    <CenterDialog
      title={t('title')}
      testId="responsibles-dialog"
      onClose={onClose}
      header={
        <p className="mt-1 text-xs break-words text-muted-foreground">
          {t('subtitle', { name: channelName })}
        </p>
      }
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={save} disabled={pending || people.length === 0}>
            {t('save')}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert variant="danger" className="mb-3">
          {ti(`errors.${error}` as never)}
        </Alert>
      ) : null}
      {people.length === 0 ? (
        <Alert variant="warn" role="note">
          {t('nobody')}
        </Alert>
      ) : (
        <ul className="flex flex-col gap-3">
          {people.map((person) => (
            <li key={person.user_id}>
              <label className="flex min-h-7 items-center gap-3 max-desk:min-h-11">
                <Checkbox
                  checked={picked.has(person.user_id)}
                  onCheckedChange={(v) =>
                    setPicked((current) => {
                      const next = new Set(current)
                      if (v === true) next.add(person.user_id)
                      else next.delete(person.user_id)
                      return next
                    })
                  }
                />
                <span className="min-w-0 font-bold break-words">{person.name || ti('noName')}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </CenterDialog>
  )
}
