'use client'
// "Mais opções" do Agendar: situação inicial (quem pode), motivo e observações.
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Choice } from '@/components/sales/new-sale-panel/shared'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { NOTES_MAX, PICKABLE_STATUSES } from '@/lib/agenda/schema'
import { needsReason } from '@/lib/agenda/status-reason'

type Status = (typeof PICKABLE_STATUSES)[number]

export function MoreSection({
  formId,
  canSetStatus,
  status,
  onStatus,
  reasonLabel,
  onChangeReason,
  reasonError,
  notes,
  onNotes,
}: {
  formId: string
  canSetStatus: boolean
  status: Status
  onStatus: (status: Status) => void
  /** O motivo já escolhido (Falta ou Desmarcado). */
  reasonLabel: string | null
  onChangeReason: () => void
  reasonError: string | null
  notes: string
  onNotes: (notes: string) => void
}) {
  const t = useTranslations('agenda.schedule')
  const ts = useTranslations('agenda.status')
  const tr = useTranslations('agenda.reason')
  const [section, setSection] = useState('')
  return (
    <Accordion type="single" collapsible value={section} onValueChange={setSection}>
      <AccordionItem value="more">
        <AccordionTrigger>{t('more')}</AccordionTrigger>
        <AccordionContent className="flex flex-col gap-4">
          {canSetStatus ? (
            <Choice
              label={t('status')}
              value={status}
              onChange={onStatus}
              options={PICKABLE_STATUSES.map((value) => ({ value, label: ts(value) }))}
              hint={reasonLabel ? `${tr('label')}: ${reasonLabel}` : undefined}
            />
          ) : null}
          {reasonLabel && needsReason(status) ? (
            <Button
              type="button"
              variant="link"
              className="self-start max-desk:min-h-11"
              onClick={onChangeReason}
            >
              {tr('change')}
            </Button>
          ) : null}
          {reasonError ? <FieldError>{reasonError}</FieldError> : null}
          <Field>
            <FieldLabel htmlFor={`${formId}-notes`}>{t('notes')}</FieldLabel>
            <Textarea
              id={`${formId}-notes`}
              value={notes}
              maxLength={NOTES_MAX}
              onChange={(e) => onNotes(e.target.value)}
            />
            <FieldDescription>{t('notesHint')}</FieldDescription>
          </Field>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
