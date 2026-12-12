'use client'
// Histórico do pedido de dados (1.38; sem desenho, doc 12 §4b): a seção "Pedidos anteriores" do
// painel "Solicitar dados" e o resumo do cabeçalho da ficha. Os dois leem a mesma ação.
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { IntakeConsent } from './intake-consent'
import { listIntakeHistory, type IntakeHistoryResult } from '@/lib/patients/intake-actions'

type Loaded = Extract<IntakeHistoryResult, { ok: true }>

/** Lê o histórico; `reload` mudando lê de novo. Falha de leitura não mostra nada (null). */
function useIntakeHistory(patientId: string, reload: unknown): Loaded | null {
  const clinic = useRenderedClinic()
  const [data, setData] = useState<Loaded | null>(null)
  useEffect(() => {
    let current = true
    listIntakeHistory(clinic, patientId)
      .then((res) => current && setData(res.ok ? res : null))
      .catch(() => current && setData(null))
    return () => {
      current = false
    }
  }, [clinic, patientId, reload])
  return data
}

export function IntakeHistorySection({ patientId, reload }: { patientId: string; reload: number }) {
  const t = useTranslations('patients.intake.history')
  // `again` muda quando o aceite é revogado: a lista é lida de novo.
  const [again, setAgain] = useState(0)
  const data = useIntakeHistory(patientId, `${String(reload)}:${again}`)
  if (!data) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" data-testid="intake-history">
      <h3 className="text-sm font-medium">{t('title')}</h3>
      {data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="intake-history-empty">
          {t('empty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.rows.map((row) => (
            <li
              key={row.id}
              className="min-w-0 rounded-md border p-3 text-sm break-words"
              data-testid="intake-history-row"
            >
              <p className="font-medium">
                {t('createdBy', {
                  channel: row.channel ? t(`channel.${row.channel}`) : t('channel.none'),
                })}
              </p>
              <p className="text-xs text-muted-foreground">
                {[row.createdAtText, row.createdByName].filter(Boolean).join(' · ')}
              </p>
              <p>{t(`status.${row.status}`, { date: row.statusDateText ?? '' })}</p>
              {row.status === 'filled' ? (
                <IntakeConsent row={row} onChanged={() => setAgain((n) => n + 1)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Linha do cabeçalho da ficha; tocar abre o painel. `reload` muda quando o painel fecha. */
export function IntakeSummaryButton({
  patientId,
  reload,
  onOpen,
}: {
  patientId: string
  reload: unknown
  onOpen: () => void
}) {
  const t = useTranslations('patients.intake.history')
  const summary = useIntakeHistory(patientId, reload)?.summary
  if (!summary) return null
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-1 inline-flex min-h-11 items-center text-left text-xs text-primary-ink underline underline-offset-3 tab:min-h-0"
      data-testid="intake-history-summary"
    >
      {t(summary.key, { count: summary.count, date: summary.date ?? '' })}
    </button>
  )
}
