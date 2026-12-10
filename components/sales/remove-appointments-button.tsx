'use client'
// "Tirar as marcações futuras (N)" no painel da venda (1.42-k): exclui as Agendadas futuras da venda;
// as sessões voltam ao saldo e a cobrança não muda. Só aparece para quem tem agenda.delete (sem a
// permissão o servidor recusa a contagem) e quando há marcação para tirar.
import { useTranslations } from 'next-intl'
import { useEffect, useState, useTransition } from 'react'
import { usePanelError } from '@/components/agenda/appointment-panel/shared'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { getSaleFutureAppointments, removeSaleFutureAppointments } from '@/lib/agenda/bulk-actions'

export function RemoveAppointmentsButton({
  saleId,
  version,
  onDone,
}: {
  saleId: string
  /** Sobe a cada gravação do painel: a contagem é lida de novo. */
  version: number
  onDone: () => void
}) {
  const t = useTranslations('sales.panel')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const [count, setCount] = useState(0)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    let stale = false
    getSaleFutureAppointments(clinic, saleId)
      .then((r) => (r.ok ? r.count : 0))
      .catch(() => 0)
      .then((n) => {
        if (!stale) setCount(n)
      })
    return () => {
      stale = true
    }
  }, [clinic, saleId, version])

  if (count === 0) return null

  const run = () =>
    start(async () => {
      let result: { ok: boolean; error: string | null }
      try {
        result = await removeSaleFutureAppointments(clinic, saleId)
      } catch {
        result = { ok: false, error: 'generic' }
      }
      if (result.ok) {
        setAsking(false)
        onDone()
      } else setError(errorText(result.error))
    })

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="self-start max-desk:min-h-11"
        data-testid="sale-remove-appointments"
        onClick={() => {
          setError(null)
          setAsking(true)
        }}
      >
        {t('removeAppointments', { count })}
      </Button>
      {asking ? (
        <ConfirmDialog
          title={t('removeAppointments', { count })}
          description={t('removeAppointmentsConfirm', { count })}
          confirmLabel={t('removeAppointmentsAction')}
          pending={pending}
          error={error}
          onConfirm={run}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  )
}
