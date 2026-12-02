'use client'
import { useTranslations } from 'next-intl'
import { createContext, useContext, useId } from 'react'

/** Erros por campo do último envio (chaves de clinicProfile.errors.*). */
export const FormErrorsContext = createContext<Record<string, string>>({})

const inputClass =
  'mt-1 w-full rounded-md border bg-card px-3 py-2 text-sm text-ink aria-[invalid=true]:border-destructive'

export function Field({
  name,
  label,
  defaultValue,
  hint,
  placeholder,
  type = 'text',
  inputMode,
  maxLength,
  required,
}: {
  name: string
  label: string
  defaultValue?: string | null
  hint?: string
  placeholder?: string
  type?: 'text' | 'email' | 'tel' | 'url'
  inputMode?: 'text' | 'numeric' | 'tel' | 'email' | 'url'
  maxLength?: number
  required?: boolean
}) {
  const errors = useContext(FormErrorsContext)
  const t = useTranslations('clinicProfile.errors')
  const id = useId()
  const code = errors[name]
  const message = code ? (t.has(code as never) ? t(code as never) : t('generic')) : null
  const describedBy = [hint ? `${id}-hint` : null, message ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ')
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        defaultValue={defaultValue ?? ''}
        placeholder={placeholder}
        maxLength={maxLength}
        required={required}
        aria-invalid={message ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={inputClass}
      />
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {message ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  )
}
