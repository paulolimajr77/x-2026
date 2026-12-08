'use client'
// "Mais opções" da venda: responsável pela venda, validade do pacote e data da venda.
import { useTranslations } from 'next-intl'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { addDaysTo } from '@/lib/finance/recurrence'
import type { SaleOptions } from '@/lib/sales/read'

export function MoreSection({
  formId,
  section,
  onSection,
  owner,
  onOwner,
  members,
  showValidUntil,
  validUntil,
  onValidUntil,
  today,
}: {
  formId: string
  section: string
  onSection: (value: string) => void
  owner: string
  onOwner: (id: string) => void
  members: SaleOptions['members']
  showValidUntil: boolean
  validUntil: string
  onValidUntil: (day: string) => void
  today: string
}) {
  const t = useTranslations('sales.panel')
  return (
    <Accordion type="single" collapsible value={section} onValueChange={onSection}>
      <AccordionItem value="more">
        <AccordionTrigger>{t('more')}</AccordionTrigger>
        <AccordionContent className="flex flex-col gap-4">
          <Field>
            <FieldLabel htmlFor={`${formId}-owner`}>{t('owner')}</FieldLabel>
            <NativeSelect
              id={`${formId}-owner`}
              value={owner}
              onChange={(e) => onOwner(e.target.value)}
            >
              <NativeSelectOption value="">{t('noOwner')}</NativeSelectOption>
              {members.map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {showValidUntil ? (
            <Field>
              <FieldLabel htmlFor={`${formId}-valid`}>{t('validUntil')}</FieldLabel>
              <Input
                id={`${formId}-valid`}
                type="date"
                min={addDaysTo(today, 0)}
                value={validUntil}
                onChange={(e) => onValidUntil(e.target.value)}
              />
              <FieldDescription>{t('validUntilHint')}</FieldDescription>
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor={`${formId}-sold`}>{t('soldOn')}</FieldLabel>
            <Input id={`${formId}-sold`} type="date" value={today} disabled readOnly />
            <FieldDescription>{t('soldOnHint')}</FieldDescription>
          </Field>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
