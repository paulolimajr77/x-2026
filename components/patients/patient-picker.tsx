'use client'
// Escolha de um paciente pelo nome (responsável, "indicado por"): mostra nome e final do
// telefone. O id escolhido vai num campo escondido; a busca em si não é enviada.
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { searchPatients } from '@/lib/patients/actions'
import type { PatientLabel } from '@/lib/patients/schema'
import { NewResponsible } from './new-responsible'

export function PatientPicker({
  name,
  label,
  selected,
  onSelect,
  onlyHolders = false,
  allowCreate = false,
}: {
  name: string
  label: string
  selected: PatientLabel | null
  onSelect: (patient: PatientLabel | null) => void
  /** Só quem pode ser responsável (não oferece dependentes). */
  onlyHolders?: boolean
  /** Sem ninguém na busca, oferece cadastrar a pessoa ali mesmo (só nome e telefone). */
  allowCreate?: boolean
}) {
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  const id = useId()
  const [query, setQuery] = useState('')
  // Mini-cadastro aberto embaixo da busca, quando ninguém foi encontrado.
  const [creating, setCreating] = useState(false)
  // Cada resposta guarda a busca que a pediu: resposta atrasada não aparece.
  const [found, setFound] = useState<{
    query: string
    patients: PatientLabel[]
    error: string | null
  } | null>(null)
  const term = query.trim()

  useEffect(() => {
    if (term.length < 2) return
    const timer = setTimeout(async () => {
      try {
        const result = await searchPatients(clinic, term, onlyHolders)
        setFound({ query: term, patients: result.patients, error: result.error })
      } catch {
        // A ação nem chegou ao servidor (rede): avisa em vez de ficar muda.
        setFound({ query: term, patients: [], error: 'searchFailed' })
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [term, clinic, onlyHolders])

  const current = term.length >= 2 && found?.query === term ? found : null

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <input type="hidden" name={name} value={selected?.id ?? ''} />
      {selected ? (
        <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border bg-card py-1 pr-1 pl-3">
          <span className="min-w-0 break-words">{selected.full_name}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('picker.remove', { name: selected.full_name })}
            onClick={() => onSelect(null)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <>
          <Input
            id={id}
            type="search"
            autoComplete="off"
            value={query}
            placeholder={t('picker.placeholder')}
            onChange={(e) => setQuery(e.target.value)}
            // Com o mini-cadastro aberto a busca fica parada: mudá-la o fecharia e perderia o
            // que foi digitado nele.
            readOnly={creating}
            // Enter na busca não envia o cadastro.
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
          />
          {current && current.patients.length > 0 ? (
            <ul aria-label={t('picker.results')} className="flex flex-col gap-1">
              {current.patients.map((p) => (
                <li key={p.id}>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 w-full flex-wrap justify-between py-1.5 text-left whitespace-normal max-desk:h-auto"
                    onClick={() => {
                      onSelect(p)
                      setQuery('')
                    }}
                  >
                    <span className="min-w-0 break-words">{p.full_name}</span>
                    {p.phone_last4 ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        {t('picker.ending', { digits: p.phone_last4 })}
                      </span>
                    ) : null}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {current?.error ? (
            <FieldError>
              {t.has(`errors.${current.error}` as never)
                ? t(`errors.${current.error}` as never)
                : t('errors.generic')}
            </FieldError>
          ) : current && current.patients.length === 0 ? (
            <>
              <p role="status" className="text-xs text-muted-foreground">
                {t('picker.none')}
              </p>
              {allowCreate ? (
                creating ? (
                  <NewResponsible
                    initialName={current.query}
                    onCreated={(patient) => {
                      onSelect(patient)
                      setQuery('')
                      setFound(null)
                      setCreating(false)
                    }}
                    onCancel={() => setCreating(false)}
                  />
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 justify-start py-1.5 text-left whitespace-normal"
                    onClick={() => setCreating(true)}
                  >
                    {t('picker.create', { name: current.query })}
                  </Button>
                )
              ) : null}
            </>
          ) : null}
        </>
      )}
    </Field>
  )
}
