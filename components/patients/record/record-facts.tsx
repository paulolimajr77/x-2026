'use client'
// Os dados do paciente no cabeçalho da ficha: telefone, NIF (com o olho), nascimento, origem,
// dependentes, responsável e convênio.
import { Eye, EyeOff } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

export type PatientsT = ReturnType<typeof useTranslations<'patients'>>

/** Texto de `patients.record.<key>`; sem a chave, a própria chave. */
export const recordLabel = (t: PatientsT, key: string) =>
  t.has(`record.${key}` as never) ? t(`record.${key}` as never) : key

export type RecordFactsData = {
  /** Quem cadastrou o paciente e o dia, já formatado (1.46); nulo sem autor conhecido. */
  createdBy: { byName: string; date: string } | null
  origin: string | null
  responsible: { id: string; name: string } | null
  dependents: { id: string; name: string }[]
  insurance: { label: string; value: string } | null
}

export function RecordFacts({
  patient,
  facts,
  canEdit,
  revealed,
  onReveal,
  onHide,
  pending,
}: {
  patient: {
    id: string
    phoneLabel: string | null
    birthDate: string | null
    age: number | null
    maskedTaxId: string | null
  }
  facts: RecordFactsData
  canEdit: boolean
  revealed: string | null
  onReveal: () => void
  onHide: () => void
  pending: boolean
}) {
  const t = useTranslations('patients')
  const label = (key: string) => recordLabel(t, key)
  const caption = 'text-xs text-muted-foreground'
  const factValue = 'text-sm font-bold break-words text-ink'
  const factLink =
    'text-sm text-primary-ink underline underline-offset-3 max-tab:inline-flex max-tab:min-h-11 max-tab:items-center'

  return (
    <dl
      className="mt-5 flex flex-wrap items-start gap-x-8 gap-y-3 max-tab:mt-4 max-tab:gap-x-5"
      data-testid="record-facts"
    >
      <div>
        <dt className={caption}>{label('phone')}</dt>
        <dd className={factValue}>{patient.phoneLabel ?? '—'}</dd>
      </div>
      <div>
        <dt className={caption}>{label('taxId')}</dt>
        <dd className={`flex items-center gap-1 ${factValue}`}>
          {patient.maskedTaxId ? (
            <>
              <span data-testid="tax-id">{revealed ?? patient.maskedTaxId}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="-my-2 max-desk:-my-3"
                aria-label={label(revealed ? 'hide' : 'reveal')}
                onClick={revealed ? onHide : onReveal}
                disabled={pending}
              >
                {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
            </>
          ) : canEdit ? (
            <Link
              href={`/pacientes/${patient.id}?editar=1`}
              className="inline-flex items-center rounded-full border border-dashed px-3 py-0.5 text-sm font-normal text-primary-ink max-tab:min-h-11"
            >
              + {label('add')}
            </Link>
          ) : (
            <span data-testid="tax-id">—</span>
          )}
        </dd>
      </div>
      <div>
        <dt className={caption}>{label('birthDate')}</dt>
        <dd className={factValue}>
          {patient.birthDate ?? '—'}
          {patient.age !== null ? ` · ${t('record.age', { age: patient.age })}` : ''}
        </dd>
      </div>
      {facts.createdBy ? (
        <div className="min-w-0" data-testid="record-created-by">
          <dt className={caption}>{label('createdByLabel')}</dt>
          <dd className={factValue}>
            {t('record.createdBy', { name: facts.createdBy.byName, date: facts.createdBy.date })}
          </dd>
        </div>
      ) : null}
      {facts.origin ? (
        <div className="min-w-0">
          <dt className={caption}>{label('origin')}</dt>
          <dd className={factValue}>{facts.origin}</dd>
        </div>
      ) : null}
      {facts.dependents.length > 0 ? (
        <div className="min-w-0">
          <dt className={caption}>{label('responsibleFor')}</dt>
          {facts.dependents.map((d) => (
            <dd key={d.id} className="break-words">
              <Link href={`/pacientes/${d.id}`} className={factLink}>
                {t('record.dependentName', { name: d.name })}
              </Link>
            </dd>
          ))}
        </div>
      ) : null}
      {facts.responsible ? (
        <div className="min-w-0">
          <dt className={caption}>{label('dependentOf')}</dt>
          <dd className="break-words">
            <Link href={`/pacientes/${facts.responsible.id}`} className={factLink}>
              {facts.responsible.name}
            </Link>
          </dd>
        </div>
      ) : null}
      {facts.insurance ? (
        <div className="min-w-0">
          <dt className={caption}>{facts.insurance.label}</dt>
          <dd className={factValue}>{facts.insurance.value}</dd>
        </div>
      ) : null}
    </dl>
  )
}
