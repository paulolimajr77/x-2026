'use client'
// Peças pequenas do painel da venda: opções lado a lado, contador com −/+ e atalhos.
import { Minus, Plus } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

/** Opções lado a lado (uma só escolhida). Tocar na já escolhida não a desmarca. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  hint?: string
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel id={id}>{label}</FieldLabel>
      <ToggleGroup
        type="single"
        spacing={0.5}
        value={value}
        onValueChange={(next) => (next ? onChange(next as T) : undefined)}
        aria-labelledby={id}
        className="max-w-full flex-wrap bg-muted p-[3px]"
      >
        {options.map((o) => (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            variant="segment"
            className="h-[34px] min-w-11 px-[13px] max-desk:h-11"
          >
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  )
}

/** Contador com −/+ e atalhos (4·5·8…). O número também se digita. */
export function Counter({
  label,
  value,
  onChange,
  min,
  max,
  shortcuts,
  shortcutLabel = String,
  minusLabel,
  plusLabel,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  shortcuts: readonly number[]
  shortcutLabel?: (value: number) => string
  minusLabel: string
  plusLabel: string
}) {
  const id = useId()
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={minusLabel}
          disabled={value <= min}
          onClick={() => onChange(clamp(value - 1))}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value}
          className="w-20 text-center"
          onChange={(e) => {
            const n = Number(e.target.value)
            if (Number.isFinite(n) && e.target.value !== '') onChange(clamp(Math.trunc(n)))
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={plusLabel}
          disabled={value >= max}
          onClick={() => onChange(clamp(value + 1))}
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {shortcuts.map((n) => (
          <Button
            key={n}
            type="button"
            variant={n === value ? 'default' : 'outline'}
            size="sm"
            aria-pressed={n === value}
            onClick={() => onChange(n)}
          >
            {shortcutLabel(n)}
          </Button>
        ))}
      </div>
    </Field>
  )
}

/** Código da recusa da prévia da venda -> chave de sales.errors. */
export const SALE_ERROR_KEYS: Record<string, string> = {
  discount_exceeds_total: 'discountExceedsTotal',
  installments_mismatch: 'installmentsMismatch',
  invalid_quantity: 'invalidQuantity',
  service_not_sold: 'serviceNotSold',
  term_not_offered: 'termNotOffered',
  per_session_only_package: 'perSessionOnlyPackage',
  appointments_exceed_quantity: 'appointmentsExceedQuantity',
  pack_mismatch: 'packMismatch',
  pack_required: 'packRequired',
  discount_not_allowed: 'discountNotAllowed',
}
