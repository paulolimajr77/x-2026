'use client'
// "Motivos de falta e desmarcação" em Configurações › Horários (1.27): criar, editar (texto e em
// que situações aparece), ordenar, arquivar e reativar. Não se apaga: o histórico aponta para o
// motivo. Arquivar e reativar pedem confirmação.
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useId, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { REASON_LABEL_MAX, type ReasonInput, type StatusReason } from '@/lib/agenda/status-reason'
import {
  addStatusReason,
  moveStatusReason,
  renameStatusReason,
  setStatusReasonActive,
  setStatusReasonApplies,
  type ReasonResult,
} from '@/lib/agenda/status-reasons'

const BLANK: ReasonInput = { label: '', appliesNoShow: true, appliesCancelled: true }
const ICON = 'size-11 desk:size-9'

export function StatusReasonsCard({
  reasons,
  canEdit,
}: {
  reasons: StatusReason[]
  canEdit: boolean
}) {
  const t = useTranslations('statusReasons')
  const tc = useTranslations('confirmations')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const [pending, startSaving] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<ReasonInput>(BLANK)
  const [editing, setEditing] = useState<{ id: string; value: ReasonInput } | null>(null)
  const [asking, setAsking] = useState<StatusReason | null>(null)

  const active = reasons.filter((r) => r.active)
  const archived = reasons.filter((r) => !r.active)

  const run = (action: () => Promise<ReasonResult>, onDone?: () => void) => {
    setError(null)
    startSaving(async () => {
      let result: ReasonResult
      try {
        result = await action()
      } catch {
        result = { ok: false, error: 'generic' }
      }
      if (result.ok) onDone?.()
      else setError(result.error ?? 'generic')
      router.refresh()
    })
  }

  const save = (reason: StatusReason, value: ReasonInput) =>
    run(
      async () => {
        // Confere tudo antes de gravar a primeira parte, para não salvar pela metade.
        if (!value.appliesNoShow && !value.appliesCancelled) {
          return { ok: false, error: 'noSituation' }
        }
        if (value.label.trim() !== reason.label) {
          const renamed = await renameStatusReason(clinic, reason.id, value.label)
          if (!renamed.ok) return renamed
        }
        if (
          value.appliesNoShow === reason.appliesNoShow &&
          value.appliesCancelled === reason.appliesCancelled
        ) {
          return { ok: true, error: null }
        }
        return setStatusReasonApplies(
          clinic,
          reason.id,
          value.appliesNoShow,
          value.appliesCancelled,
        )
      },
      () => setEditing(null),
    )

  const situations = (r: StatusReason) =>
    [r.appliesNoShow ? t('noShow') : null, r.appliesCancelled ? t('cancelled') : null]
      .filter(Boolean)
      .join(' · ')

  return (
    <Card data-testid="status-reasons">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t('hint')}</p>
        <div role="status">
          {error ? (
            <Alert variant="danger">
              {t(`errors.${t.has(`errors.${error}` as never) ? error : 'generic'}` as never)}
            </Alert>
          ) : null}
        </div>

        <ul className="flex flex-col divide-y">
          {active.map((reason, index) => (
            <li key={reason.id} className="py-2" data-testid="status-reason">
              {editing?.id === reason.id ? (
                <ReasonForm
                  value={editing.value}
                  onChange={(value) => setEditing({ id: reason.id, value })}
                  onSubmit={() => save(reason, editing.value)}
                  submitLabel={t('save')}
                  onCancel={() => setEditing(null)}
                  pending={pending}
                />
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm break-words text-ink">{reason.label}</p>
                    <p className="text-xs text-muted-foreground">{situations(reason)}</p>
                  </div>
                  {canEdit ? (
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={ICON}
                        aria-label={t('up', { name: reason.label })}
                        disabled={pending || index === 0}
                        onClick={() => run(() => moveStatusReason(clinic, reason.id, 'up'))}
                      >
                        <ArrowUpIcon aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={ICON}
                        aria-label={t('down', { name: reason.label })}
                        disabled={pending || index === active.length - 1}
                        onClick={() => run(() => moveStatusReason(clinic, reason.id, 'down'))}
                      >
                        <ArrowDownIcon aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="max-desk:min-h-11"
                        aria-label={t('renameLabel', { name: reason.label })}
                        disabled={pending}
                        onClick={() => setEditing({ id: reason.id, value: { ...reason } })}
                      >
                        {t('rename')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="max-desk:min-h-11"
                        aria-label={t('archiveLabel', { name: reason.label })}
                        disabled={pending}
                        onClick={() => setAsking(reason)}
                      >
                        {t('archive')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>

        {canEdit ? (
          <ReasonForm
            value={draft}
            onChange={setDraft}
            onSubmit={() =>
              run(
                () => addStatusReason(clinic, draft),
                () => setDraft(BLANK),
              )
            }
            submitLabel={t('add')}
            pending={pending}
          />
        ) : null}

        {archived.length > 0 ? (
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-ink">{t('archived')}</h3>
            <ul className="flex flex-col divide-y">
              {archived.map((reason) => (
                <li
                  key={reason.id}
                  className="flex flex-wrap items-center gap-2 py-2"
                  data-testid="status-reason-archived"
                >
                  <span className="min-w-0 flex-1 text-sm break-words text-muted-foreground">
                    {reason.label}
                  </span>
                  {canEdit ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="max-desk:min-h-11"
                      aria-label={t('restoreLabel', { name: reason.label })}
                      disabled={pending}
                      onClick={() => setAsking(reason)}
                    >
                      {t('restore')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>

      {asking ? (
        <ConfirmDialog
          testId="status-reason-confirm"
          title={tc(asking.active ? 'reasonArchive.title' : 'reasonRestore.title')}
          description={tc(asking.active ? 'reasonArchive.text' : 'reasonRestore.text', {
            name: asking.label,
          })}
          confirmLabel={tc(asking.active ? 'reasonArchive.yes' : 'reasonRestore.yes')}
          pending={pending}
          onClose={() => setAsking(null)}
          onConfirm={() => {
            const reason = asking
            setAsking(null)
            run(() => setStatusReasonActive(clinic, reason.id, !reason.active))
          }}
        />
      ) : null}
    </Card>
  )
}

function ReasonForm({
  value,
  onChange,
  onSubmit,
  onCancel,
  submitLabel,
  pending,
}: {
  value: ReasonInput
  onChange: (value: ReasonInput) => void
  onSubmit: () => void
  onCancel?: () => void
  submitLabel: string
  pending: boolean
}) {
  const t = useTranslations('statusReasons')
  const id = useId()
  return (
    <form
      noValidate
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <label htmlFor={`${id}-name`} className="text-sm font-bold text-ink">
        {t('name')}
      </label>
      <Input
        id={`${id}-name`}
        value={value.label}
        maxLength={REASON_LABEL_MAX}
        className="max-desk:h-11"
        onChange={(e) => onChange({ ...value, label: e.target.value })}
      />
      <div className="flex flex-wrap items-center gap-x-5">
        {(
          [
            ['appliesNoShow', 'noShow'],
            ['appliesCancelled', 'cancelled'],
          ] as const
        ).map(([field, name]) => (
          <label key={field} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              checked={value[field]}
              onCheckedChange={(next) => onChange({ ...value, [field]: next === true })}
            />
            {t(name)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="max-desk:min-h-11" disabled={pending}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="outline" className="max-desk:min-h-11" onClick={onCancel}>
            {t('cancel')}
          </Button>
        ) : null}
      </div>
    </form>
  )
}
