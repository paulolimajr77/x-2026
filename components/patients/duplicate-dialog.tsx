'use client'
// Telefone já cadastrado (desenho §8, melhoria 1): "É dependente de…", "Cadastrar mesmo
// assim" ou "Cancelar". Nada foi gravado até aqui.
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { RELATIONSHIPS, type DuplicatePatient } from '@/lib/patients/schema'

export type DuplicateDecision =
  | { duplicateDecision: 'create_anyway' }
  | { duplicateDecision: 'dependent'; responsibleId: string; relationship: string }

export function DuplicateDialog({
  duplicates,
  responsibles,
  pending,
  onDecide,
  onCancel,
}: {
  duplicates: DuplicatePatient[]
  /** Quem pode ser o responsável: titulares, nunca um dependente. */
  responsibles: DuplicatePatient[]
  pending: boolean
  onDecide: (decision: DuplicateDecision) => void
  onCancel: () => void
}) {
  const t = useTranslations('patients')
  const id = useId()
  const [responsibleId, setResponsibleId] = useState(responsibles[0]?.id ?? '')
  const [relationship, setRelationship] = useState('')
  const [missing, setMissing] = useState(false)

  return (
    <CenterDialog
      title={t('duplicate.title')}
      onClose={onCancel}
      testId="duplicate-dialog"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('duplicate.cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onDecide({ duplicateDecision: 'create_anyway' })}
          >
            {t('duplicate.createAnyway')}
          </Button>
          {responsibles.length > 0 ? (
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                if (!relationship) setMissing(true)
                else onDecide({ duplicateDecision: 'dependent', responsibleId, relationship })
              }}
            >
              {t('duplicate.dependent')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="break-words">
          {t('duplicate.users', { names: duplicates.map((p) => p.name).join(', ') })}
        </p>
        {responsibles.length === 0 ? (
          <p>{t('duplicate.noHolder')}</p>
        ) : (
          <>
            <p id={`${id}-who`} className="font-semibold">
              {t('duplicate.responsible')}
            </p>
            <RadioGroup
              value={responsibleId}
              onValueChange={setResponsibleId}
              aria-labelledby={`${id}-who`}
            >
              {responsibles.map((p) => (
                <Label
                  key={p.id}
                  htmlFor={`${id}-${p.id}`}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border bg-card px-3 py-2"
                >
                  <RadioGroupItem id={`${id}-${p.id}`} value={p.id} />
                  <span className="min-w-0 break-words">{p.name}</span>
                </Label>
              ))}
            </RadioGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-relationship`}>
                {t('form.fields.relationship')}
              </FieldLabel>
              <NativeSelect
                id={`${id}-relationship`}
                value={relationship}
                aria-invalid={missing && !relationship ? true : undefined}
                onChange={(e) => setRelationship(e.target.value)}
              >
                <NativeSelectOption value="">{t('form.select')}</NativeSelectOption>
                {RELATIONSHIPS.map((key) => (
                  <NativeSelectOption key={key} value={key}>
                    {t(`relationships.${key}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {missing && !relationship ? (
                <FieldError>{t('errors.relationshipRequired')}</FieldError>
              ) : null}
            </Field>
          </>
        )}
      </div>
    </CenterDialog>
  )
}
