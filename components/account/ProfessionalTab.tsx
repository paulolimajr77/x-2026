'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Card } from '@/components/ui/card'
import type { AgendaColorKey } from '@/lib/agenda/colors'
import { AgendaColorPicker } from './AgendaColorPicker'
import { formStatus, type FormBinding } from './FormStatus'

export function ProfessionalTab({
  form,
  council,
  councilNumber,
  specialty,
  color: saved,
  usedByOthers,
}: {
  form: FormBinding
  council: string | null
  councilNumber: string | null
  specialty: string | null
  color: AgendaColorKey
  usedByOthers: AgendaColorKey[]
}) {
  const t = useTranslations('myProfile')
  const [color, setColor] = useState(saved)
  const rows = [
    ['council', council],
    ['councilNumber', councilNumber],
    ['specialty', specialty],
  ] as const

  return (
    <form
      id={form.id}
      action={form.action}
      onSubmit={keepValues(form.action)}
      className="flex flex-col gap-4"
    >
      {formStatus(form, t)}
      <Card className="gap-3 px-5 max-tab:px-3.5" data-testid="professional-info">
        <h2 className="text-[1.1em] font-semibold">{t('professional.title')}</h2>
        <dl className="grid grid-cols-[minmax(0,9em)_minmax(0,1fr)] gap-x-3 gap-y-2">
          {rows.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{t(`professional.${key}`)}</dt>
              <dd className="font-semibold break-words" data-testid={`professional-${key}`}>
                {value ?? t('professional.empty')}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">{t('professional.note')}</p>
      </Card>
      <Card className="gap-3 px-5 max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold">{t('professional.color')}</h2>
        <AgendaColorPicker
          value={color}
          onChange={setColor}
          usedByOthers={usedByOthers}
          hideLabel
        />
      </Card>
    </form>
  )
}
