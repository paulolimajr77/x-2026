'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { createContext, useActionState, useContext, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { INITIAL_FORM_STATE, type ClinicFormState } from '@/lib/clinic/profile'
import { FormErrorsContext } from './Field'

type CardAction = (
  renderedOrgId: string,
  prev: ClinicFormState,
  form: FormData,
) => Promise<ClinicFormState>

const OpenEditorContext = createContext<() => void>(() => {})

/** "+ Adicionar" no lugar de um dado vazio: abre o mesmo painel do botão "Editar" do cartão. */
export function AddValue({ field }: { field: string }) {
  const t = useTranslations('clinicProfile')
  const open = useContext(OpenEditorContext)
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      aria-label={t('addNamed', { field })}
      className="border-dashed text-primary-ink"
      onClick={open}
    >
      <Plus aria-hidden="true" />
      {t('add')}
    </Button>
  )
}

/**
 * Cartão de um grupo de dados da clínica: resumo em leitura e, para quem pode editar, o botão
 * "Editar" que abre o painel lateral com o formulário (children). Salvou: o painel fecha e a
 * página se atualiza (a ação revalida a rota).
 */
export function ProfileCard({
  id,
  title,
  icon,
  missing = 0,
  summary,
  action,
  canEdit,
  children,
}: {
  id: string
  title: string
  icon: React.ReactNode
  /** Quantos dados obrigatórios deste cartão ainda faltam. */
  missing?: number
  summary: React.ReactNode
  action: CardAction
  canEdit: boolean
  children: React.ReactNode
}) {
  const t = useTranslations('clinicProfile')
  const clinic = useRenderedClinic()
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [state, formAction, pending] = useActionState<ClinicFormState, FormData>(
    async (prev, form) => {
      const result = await action(clinic, prev, form)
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
      className="min-w-0"
    >
      <Card>
        <CardContent className="flex flex-col gap-3">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span
              aria-hidden="true"
              className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink [&>svg]:size-[18px]"
            >
              {icon}
            </span>
            <h2 id={`${formId}-title`} className="min-w-0 flex-1 text-[1.1em] font-semibold">
              {title}
            </h2>
            {missing > 0 ? (
              <Badge variant="warn">{t('cardMissing', { count: missing })}</Badge>
            ) : null}
            {canEdit ? (
              <Button type="button" variant="outline" onClick={() => setOpen(true)}>
                {t('edit')}
              </Button>
            ) : null}
          </header>
          <OpenEditorContext.Provider value={() => setOpen(true)}>
            {summary}
          </OpenEditorContext.Provider>
        </CardContent>
      </Card>

      <SidePanel
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        actionLabel={pending ? t('saving') : t('save')}
        actionFormId={formId}
        actionDisabled={pending}
      >
        <form
          id={formId}
          action={formAction}
          onSubmit={keepValues(formAction)}
          className="flex flex-col gap-4"
        >
          <FormErrorsContext.Provider value={state.fieldErrors}>
            {children}
          </FormErrorsContext.Provider>
          {state.error ? (
            <Alert variant="danger">
              {t.has(`errors.${state.error}` as never)
                ? t(`errors.${state.error}` as never)
                : t('errors.generic')}
            </Alert>
          ) : null}
        </form>
      </SidePanel>
    </section>
  )
}
