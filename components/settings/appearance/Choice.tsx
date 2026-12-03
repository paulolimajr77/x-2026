'use client'
import { useId } from 'react'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

/** Título e explicação de um grupo de opções da tela de Aparência. */
export function ChoiceTitle({ id, title, hint }: { id: string; title: string; hint: string }) {
  return (
    <div>
      <h2 id={id} className="text-[0.95em] font-semibold">
        {title}
      </h2>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
    </div>
  )
}

/** Uma escolha entre poucas opções, em botões lado a lado (grupo de opções de verdade). */
export function Choice<T extends string>({
  name,
  title,
  hint,
  value,
  options,
  onChange,
}: {
  name: string
  title: string
  hint: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <ChoiceTitle id={id} title={title} hint={hint} />
      <RadioGroup
        name={name}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        className="flex flex-wrap gap-2.5"
      >
        {options.map((option) => (
          <Label
            key={option.value}
            htmlFor={`${id}-${option.value}`}
            data-testid={`option-${name}-${option.value}`}
            className="relative flex min-h-12 min-w-[7.8em] cursor-pointer items-start rounded-box border-2 bg-card px-3 py-2.5 text-sm font-bold has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-focus-visible:outline-solid has-data-checked:border-brand has-data-checked:bg-primary-soft has-data-checked:text-primary-ink"
          >
            {/* O círculo fica só para o teclado e o leitor de tela: o botão inteiro marca. */}
            <span className="sr-only">
              <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
            </span>
            {option.label}
          </Label>
        ))}
      </RadioGroup>
    </div>
  )
}
