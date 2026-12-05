'use client'
// Responsável que ainda não é paciente: mini-cadastro de nome e telefone, aberto embaixo da
// busca. NÃO usa <form> (já está dentro do cadastro do paciente) e os campos não têm `name`,
// para não irem junto no envio do cadastro de fora.
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { createResponsible } from '@/lib/patients/actions'
import type { PatientLabel } from '@/lib/patients/schema'

export function NewResponsible({
  initialName,
  onCreated,
  onCancel,
}: {
  initialName: string
  onCreated: (patient: PatientLabel) => void
  onCancel: () => void
}) {
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  const id = useId()
  const [name, setName] = useState(initialName)
  const [phone, setPhone] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // Titulares que já usam o número: a pessoa escolhe um deles em vez de cadastrar de novo.
  const [taken, setTaken] = useState<PatientLabel[]>([])

  const message = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  const fieldMessage = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.review')

  const save = async () => {
    setPending(true)
    setError(null)
    setFieldErrors({})
    setTaken([])
    try {
      const result = await createResponsible(clinic, { full_name: name, phone })
      if (result.ok) {
        onCreated(result.patient)
        return
      }
      setFieldErrors(result.fieldErrors)
      if (result.error === 'phoneInUse' && result.existing && result.existing.length > 0) {
        setTaken(result.existing)
      } else {
        setError(result.error)
      }
    } catch {
      // A ação nem chegou ao servidor (rede).
      setError('generic')
    } finally {
      setPending(false)
    }
  }

  // Enter nos campos não envia o cadastro do paciente.
  const noSubmit = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.preventDefault()
  }

  const field = (
    key: 'name' | 'phone',
    label: string,
    props: React.ComponentProps<typeof Input>,
    value: string,
    onChange: (value: string) => void,
  ) => {
    const fieldId = `${id}-${key}`
    const code = fieldErrors[key === 'name' ? 'full_name' : 'phone']
    return (
      <Field data-invalid={code ? true : undefined}>
        <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
        <Input
          {...props}
          id={fieldId}
          value={value}
          aria-invalid={code ? true : undefined}
          aria-describedby={code ? `${fieldId}-error` : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={noSubmit}
        />
        {code ? <FieldError id={`${fieldId}-error`}>{fieldMessage(code)}</FieldError> : null}
      </Field>
    )
  }

  return (
    <div
      data-testid="new-responsible"
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <h4 className="text-sm font-bold text-ink">{t('newResponsible.title')}</h4>
      {field('name', t('newResponsible.name'), { autoComplete: 'off' }, name, setName)}
      {field(
        'phone',
        t('newResponsible.phone'),
        { type: 'tel', inputMode: 'tel' },
        phone,
        setPhone,
      )}
      {error ? <FieldError>{message(error)}</FieldError> : null}
      {taken.length > 0 ? (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {t('newResponsible.phoneInUse')}
          </p>
          <ul className="flex flex-col gap-1">
            {taken.map((p) => (
              <li key={p.id}>
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto min-h-11 w-full justify-start py-1.5 text-left whitespace-normal"
                  onClick={() => onCreated(p)}
                >
                  {t('newResponsible.choose', { name: p.full_name })}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('newResponsible.cancel')}
        </Button>
        <Button type="button" disabled={pending} onClick={save}>
          {t('newResponsible.save')}
        </Button>
      </div>
    </div>
  )
}
