'use client'
// Seleção na aba Atendimentos (1.42-j): a barra "N selecionadas · Desmarcar · Excluir" e as janelas
// de confirmação. No celular a barra fica fixa embaixo. Quem chama passa só as marcações escolhidas.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ReasonRadios, useStatusReasons } from '@/components/agenda/cancel-fields'
import { usePanelError } from '@/components/agenda/appointment-panel/shared'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { bulkUpdateAppointments } from '@/lib/agenda/bulk-actions'

export type BulkItem = { id: string; updatedAt: string }

function BulkDialog({
  action,
  items,
  onClose,
  onDone,
}: {
  action: 'cancel' | 'delete'
  items: BulkItem[]
  onClose: () => void
  onDone: () => void
}) {
  const t = useTranslations('patients.record.bulk')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const router = useRouter()
  const reasons = useStatusReasons('cancelled')
  const [reasonId, setReasonId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const cancelling = action === 'cancel'

  const run = () =>
    start(async () => {
      let result: { ok: boolean; error: string | null }
      try {
        result = await bulkUpdateAppointments(clinic, {
          action,
          items: items.map((item) => ({ id: item.id, seenUpdatedAt: item.updatedAt })),
          ...(cancelling ? { reasonId } : {}),
        })
      } catch {
        result = { ok: false, error: 'generic' }
      }
      if (result.ok) {
        router.refresh()
        onDone()
      } else setError(errorText(result.error))
    })

  return (
    <ConfirmDialog
      title={t(cancelling ? 'cancel' : 'delete')}
      description={t(cancelling ? 'cancelConfirm' : 'deleteConfirm', { count: items.length })}
      confirmLabel={t(cancelling ? 'cancelAction' : 'deleteAction')}
      confirmDisabled={cancelling && !reasonId}
      pending={pending}
      error={error}
      onConfirm={run}
      onClose={onClose}
    >
      {cancelling ? (
        <ReasonRadios reasons={reasons} value={reasonId} onChange={setReasonId} />
      ) : null}
    </ConfirmDialog>
  )
}

export function BulkBar({
  items,
  canCancel,
  canDelete,
  onDone,
}: {
  items: BulkItem[]
  canCancel: boolean
  canDelete: boolean
  onDone: () => void
}) {
  const t = useTranslations('patients.record.bulk')
  const [asking, setAsking] = useState<'cancel' | 'delete' | null>(null)
  if (items.length === 0) return null
  return (
    <>
      <div
        data-testid="bulk-bar"
        className="flex flex-wrap items-center gap-2 border-t bg-card p-3 max-tab:fixed max-tab:inset-x-0 max-tab:bottom-0 max-tab:z-30 max-tab:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-tab:shadow-lg"
      >
        <span data-testid="bulk-count" className="mr-auto text-sm font-bold text-ink">
          {t('selected', { count: items.length })}
        </span>
        {canCancel ? (
          <Button
            type="button"
            variant="outline"
            className="max-desk:min-h-11"
            data-testid="bulk-cancel"
            onClick={() => setAsking('cancel')}
          >
            {t('cancel')}
          </Button>
        ) : null}
        {canDelete ? (
          <Button
            type="button"
            variant="destructive"
            className="max-desk:min-h-11"
            data-testid="bulk-delete"
            onClick={() => setAsking('delete')}
          >
            {t('delete')}
          </Button>
        ) : null}
      </div>
      {asking ? (
        <BulkDialog
          action={asking}
          items={items}
          onClose={() => setAsking(null)}
          onDone={() => {
            setAsking(null)
            onDone()
          }}
        />
      ) : null}
    </>
  )
}
