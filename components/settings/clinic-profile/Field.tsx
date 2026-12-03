'use client'
import { useTranslations } from 'next-intl'
import { createContext, useContext, useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Erros por campo do último envio (chaves de clinicProfile.errors.*). */
export const FormErrorsContext = createContext<Record<string, string>>({})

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
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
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
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {message ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  )
}
