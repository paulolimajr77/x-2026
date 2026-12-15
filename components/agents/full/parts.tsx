'use client'
// Peças do editor Completo (B7Config1–3): seção com atalho, grupo de opções, linha com interruptor e
// campo numérico. Os ids dos campos são as chaves do erro de validação (a tela rola até o campo).
import { LockIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import type { EditorValues, FormSettings, Num } from '@/lib/ai/agents/form'

export const fieldId = (key: string) => `agent-field-${key}`
export const sectionId = (key: string) => `agent-sec-${key}`

/** O que cada seção recebe: o estado único, quem muda e se os campos estão travados. */
export type SectionProps = {
  values: EditorValues
  set: (patch: Partial<EditorValues>) => void
  setS: (patch: Partial<FormSettings>) => void
  locked: boolean
}

export function Section({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <section id={sectionId(id)} className="flex scroll-mt-24 flex-col gap-4 border-t pt-5">
      <h2 className="text-lg font-bold text-ink">{title}</h2>
      {children}
    </section>
  )
}

export function Segmented<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  id: string
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  disabled: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span id={fieldId(id)} className="text-sm font-bold text-ink">
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={fieldId(id)}
        className="flex w-full flex-wrap gap-0.5 rounded-lg bg-muted p-[3px]"
      >
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={value === option.value ? 'outline' : 'ghost'}
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className="max-desk:min-h-11"
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** "Sempre" (não se desliga) ou "Em breve": etiqueta no lugar do interruptor. */
export function Tag({ children, locked }: { children: ReactNode; locked?: boolean }) {
  return (
    <Badge variant="neutral" className="flex-none">
      {locked ? <LockIcon aria-hidden="true" /> : null}
      {children}
    </Badge>
  )
}

export function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
  tag,
  mark,
}: {
  id: string
  label: string
  hint?: ReactNode
  checked?: boolean
  onChange?: (on: boolean) => void
  disabled?: boolean
  /** No lugar do interruptor. */
  tag?: ReactNode
  /** Ao lado do nome ("Atenção"). */
  mark?: ReactNode
}) {
  return (
    <Field
      orientation="horizontal"
      className="justify-between gap-3 border-t pt-3 first:border-t-0"
    >
      <div className="min-w-0">
        <FieldLabel htmlFor={fieldId(id)} className="flex-wrap">
          {label}
          {mark}
        </FieldLabel>
        {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      </div>
      {tag ?? (
        <Switch
          id={fieldId(id)}
          checked={checked ?? false}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      )}
    </Field>
  )
}

export function NumberField({
  id,
  label,
  hint,
  value,
  onChange,
  disabled,
  step,
}: {
  id: string
  label: string
  hint?: string
  value: Num
  onChange: (value: Num) => void
  disabled: boolean
  step?: number
}) {
  return (
    <Field>
      <FieldLabel htmlFor={fieldId(id)}>{label}</FieldLabel>
      <Input
        id={fieldId(id)}
        type="number"
        inputMode="decimal"
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.valueAsNumber
          onChange(event.target.value === '' || Number.isNaN(next) ? '' : next)
        }}
      />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  )
}
