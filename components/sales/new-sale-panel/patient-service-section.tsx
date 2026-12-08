'use client'
// Quem compra e o quê: o paciente (fixo quando a venda nasce de um atendimento) e o serviço.
import { useTranslations } from 'next-intl'
import { PatientPicker } from '@/components/patients/patient-picker'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { PatientLabel } from '@/lib/patients/schema'
import type { SaleOptions } from '@/lib/sales/read'

export function PatientServiceSection({
  formId,
  linked,
  patient,
  onPatient,
  canCreatePatient,
  onCreatePatient,
  createdName,
  services,
  serviceId,
  hasService,
  onService,
}: {
  formId: string
  /** "Vender um pacote novo": paciente e serviço são os do atendimento. */
  linked: boolean
  patient: PatientLabel | null
  onPatient: (patient: PatientLabel | null) => void
  canCreatePatient: boolean
  onCreatePatient: () => void
  createdName: string | null
  services: SaleOptions['services']
  serviceId: string
  hasService: boolean
  onService: (id: string) => void
}) {
  const t = useTranslations('sales.panel')
  return (
    <>
      <div className="flex flex-col gap-2">
        {linked ? (
          // O paciente é o do atendimento: não se troca.
          <p className="text-sm">
            <span className="font-bold text-ink">{t('patient')}: </span>
            {patient?.full_name}
          </p>
        ) : (
          <PatientPicker
            name="patient_id"
            label={t('patient')}
            selected={patient}
            onSelect={onPatient}
          />
        )}
        {!patient && canCreatePatient ? (
          <Button type="button" variant="link" className="self-start" onClick={onCreatePatient}>
            {t('newPatient')}
          </Button>
        ) : null}
        {createdName ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t('patientCreated', { name: createdName })}
          </p>
        ) : null}
      </div>

      <Field>
        <FieldLabel htmlFor={`${formId}-service`}>{t('service')}</FieldLabel>
        <NativeSelect
          id={`${formId}-service`}
          value={serviceId}
          disabled={linked}
          onChange={(e) => onService(e.target.value)}
        >
          <NativeSelectOption value="">{t('chooseService')}</NativeSelectOption>
          {services.map((s) => (
            <NativeSelectOption key={s.id} value={s.id} disabled={!s.sellsPackage && !s.sellsPlan}>
              {s.sellsPackage || s.sellsPlan ? s.name : t('singleOnly', { name: s.name })}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {services.length === 0 ? <FieldDescription>{t('noServices')}</FieldDescription> : null}
        {!hasService && services.some((s) => !s.sellsPackage && !s.sellsPlan) ? (
          <FieldDescription>{t('singleOnlyHint')}</FieldDescription>
        ) : null}
      </Field>
    </>
  )
}
