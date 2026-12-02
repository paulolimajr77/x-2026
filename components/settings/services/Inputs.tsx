'use client'
import { useId } from 'react'

const inputClass =
  'w-full rounded-md border bg-card px-3 py-2 text-sm text-ink aria-[invalid=true]:border-destructive'

/** Campo de texto controlado, com rótulo, dica, erro e adorno opcional (símbolo da moeda, %). */
export function TextInput({
  label,
  value,
  onChange,
  error,
  hint,
  prefix,
  suffix,
  inputMode,
  placeholder,
  maxLength,
  name,
  describedBy,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  /** Mensagem já traduzida. */
  error?: string | null
  hint?: string
  prefix?: string
  suffix?: string
  inputMode?: 'text' | 'numeric' | 'decimal'
  placeholder?: string
  maxLength?: number
  name?: string
  describedBy?: string
}) {
  const id = useId()
  const described =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null, describedBy]
      .filter(Boolean)
      .join(' ') || undefined
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        {prefix ? <span className="text-sm text-muted-foreground">{prefix}</span> : null}
        <input
          id={id}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode={inputMode}
          placeholder={placeholder}
          maxLength={maxLength}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          className={inputClass}
        />
        {suffix ? <span className="text-sm text-muted-foreground">{suffix}</span> : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function TextArea({
  label,
  value,
  onChange,
  error,
  hint,
  maxLength,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  error?: string | null
  hint?: string
  maxLength?: number
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={maxLength}
        rows={3}
        aria-invalid={error ? true : undefined}
        className={`${inputClass} mt-1`}
      />
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** Interruptor acessível (checkbox com papel de switch). */
export function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-4 w-4"
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {hint ? (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  )
}
