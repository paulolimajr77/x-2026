'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { INITIAL_FORM_STATE, type ClinicFormState } from '@/lib/clinic/profile'
import { FormErrorsContext } from './Field'

type CardAction = (prev: ClinicFormState, form: FormData) => Promise<ClinicFormState>

/**
 * Cartão de um grupo de dados da clínica: resumo em leitura e, para quem pode editar, o botão
 * "Editar" que abre o painel lateral com o formulário (children). Salvou: o painel fecha e a
 * página se atualiza (a ação revalida a rota).
 */
export function ProfileCard({
  id,
  title,
  summary,
  action,
  canEdit,
  children,
}: {
  id: string
  title: string
  summary: React.ReactNode
  action: CardAction
  canEdit: boolean
  children: React.ReactNode
}) {
  const t = useTranslations('clinicProfile')
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [state, formAction, pending] = useActionState<ClinicFormState, FormData>(
    async (prev, form) => {
      const result = await action(prev, form)
      if (result.ok) setOpen(false)
      return result
    },
    INITIAL_FORM_STATE,
  )

  return (
    <section
      id={`card-${id}`}
      data-testid={`card-${id}`}
      aria-labelledby={`${formId}-title`}
      className="rounded-lg border bg-card p-4"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 id={`${formId}-title`} className="text-base font-semibold text-ink">
          {title}
        </h2>
        {canEdit ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="rounded-md border px-3 py-1 text-sm hover:bg-accent"
          >
            {t('edit')}
          </button>
        ) : null}
      </header>
      <div className="mt-3">{summary}</div>

      <SidePanel
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        actionLabel={pending ? t('saving') : t('save')}
        actionFormId={formId}
        actionDisabled={pending}
      >
        <form id={formId} action={formAction} className="flex flex-col gap-4">
          <FormErrorsContext.Provider value={state.fieldErrors}>
            {children}
          </FormErrorsContext.Provider>
          {state.error ? (
            <p role="alert" className="text-sm text-destructive">
              {t.has(`errors.${state.error}` as never)
                ? t(`errors.${state.error}` as never)
                : t('errors.generic')}
            </p>
          ) : null}
        </form>
      </SidePanel>
    </section>
  )
}
