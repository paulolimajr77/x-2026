'use client'
// Campos usados pelas janelas de desmarcar (1.27) e de remarcar (1.34): a lista de motivos, "Quem
// pediu?" e o perdão da perda.
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { reasonsFor, type ReasonStatus, type StatusReason } from '@/lib/agenda/status-reason'
import { listStatusReasons } from '@/lib/agenda/status-reasons'

export type Requester = 'patient' | 'clinic'

const WAIVER_MIN = 5
const WAIVER_MAX = 200

/** Nulo = sem perdão; marcado, a justificativa precisa de 5 a 200 caracteres. */
export const waiverReady = (waiver: string | null) =>
  waiver === null || (waiver.trim().length >= WAIVER_MIN && waiver.trim().length <= WAIVER_MAX)

export function useStatusReasons(status: ReasonStatus) {
  const clinic = useRenderedClinic()
  const [loaded, setLoaded] = useState<{ reasons: StatusReason[]; failed: boolean } | null>(null)

  useEffect(() => {
    let stale = false
    const load = async () => {
      let next = { reasons: [] as StatusReason[], failed: true }
      try {
        const result = await listStatusReasons(clinic)
        next = { reasons: result.reasons, failed: !result.ok }
      } catch {
        // Fica o aviso de falha; nada é gravado sem motivo.
      }
      if (!stale) setLoaded(next)
    }
    void load()
    return () => {
      stale = true
    }
  }, [clinic])

  return {
    loading: loaded === null,
    failed: loaded?.failed ?? false,
    options: reasonsFor(loaded?.reasons ?? [], status),
  }
}

const OPTION = 'flex min-h-11 cursor-pointer items-center gap-2 text-sm'

function Legend({ text }: { text: string }) {
  const t = useTranslations('agenda.reason')
  return (
    <legend className="mb-1 text-sm font-bold text-ink">
      {text} <span className="font-normal">({t('required')})</span>
    </legend>
  )
}

export function ReasonRadios({
  reasons,
  value,
  onChange,
}: {
  reasons: ReturnType<typeof useStatusReasons>
  value: string
  onChange: (id: string) => void
}) {
  const t = useTranslations('agenda.reason')
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <Legend text={t('label')} />
      {reasons.loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('loading')}
        </p>
      ) : reasons.failed ? (
        <Alert variant="danger">{t('loadError')}</Alert>
      ) : reasons.options.length === 0 ? (
        <Alert variant="warn">{t('empty')}</Alert>
      ) : (
        <RadioGroup value={value} onValueChange={onChange} className="gap-0">
          {reasons.options.map((reason) => (
            <label key={reason.id} htmlFor={`${id}-${reason.id}`} className={OPTION}>
              <RadioGroupItem id={`${id}-${reason.id}`} value={reason.id} />
              {reason.label}
            </label>
          ))}
        </RadioGroup>
      )}
    </fieldset>
  )
}

export function RequesterField({
  value,
  onChange,
}: {
  value: Requester | null
  onChange: (value: Requester) => void
}) {
  const t = useTranslations('agenda.late')
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" data-testid="cancel-requester">
      <Legend text={t('whoAsked')} />
      <RadioGroup
        value={value ?? ''}
        onValueChange={(next) => onChange(next as Requester)}
        className="flex flex-wrap gap-x-6 gap-y-0"
      >
        {(['patient', 'clinic'] as const).map((who) => (
          <label key={who} htmlFor={`${id}-${who}`} className={OPTION}>
            <RadioGroupItem id={`${id}-${who}`} value={who} />
            {t(who)}
          </label>
        ))}
      </RadioGroup>
    </fieldset>
  )
}

/** "Perdoar a perda": só aparece para quem tem a permissão (o banco confere de novo). */
export function WaiverField({
  value,
  onChange,
}: {
  value: string | null
  onChange: (value: string | null) => void
}) {
  const t = useTranslations('agenda.late')
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={`${id}-waive`} className={OPTION}>
        <Checkbox
          id={`${id}-waive`}
          checked={value !== null}
          onCheckedChange={(checked) => onChange(checked === true ? '' : null)}
        />
        {t('waive')}
      </label>
      {value !== null ? (
        <Field>
          <FieldLabel htmlFor={`${id}-note`}>{t('waiverNote')}</FieldLabel>
          <Textarea
            id={`${id}-note`}
            value={value}
            maxLength={WAIVER_MAX}
            onChange={(e) => onChange(e.target.value)}
          />
          <FieldDescription>{t('waiverHint')}</FieldDescription>
        </Field>
      ) : null}
    </div>
  )
}
