'use client'
import { unstable_rethrow } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useActionState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import type { AdminFormState } from '@/lib/admin/actions'

const INITIAL: AdminFormState = { error: null }

/**
 * Formulário de uma ação da administração: o que foi digitado fica na tela e o motivo de não ter
 * gravado aparece embaixo, tanto a recusa do banco quanto a falha do envio (sem rede, erro do
 * servidor, ação que mudou depois de uma publicação).
 */
export function AdminActionForm({
  action,
  children,
  ...props
}: Omit<React.ComponentProps<'form'>, 'action' | 'onSubmit'> & {
  action: (data: FormData) => Promise<AdminFormState>
}) {
  const t = useTranslations('admin.errors')
  const [state, dispatch] = useActionState(async (_prev: AdminFormState, data: FormData) => {
    try {
      return await action(data)
    } catch (error) {
      // Redirecionamento e 404 da conferência de acesso seguem o caminho deles.
      unstable_rethrow(error)
      return { error: 'notSaved' }
    }
  }, INITIAL)

  return (
    <form {...props} action={dispatch} onSubmit={keepValues(dispatch)}>
      {children}
      {state.error ? (
        <Alert variant="danger" className="w-full" data-testid="admin-error">
          {t(state.error as 'generic')}
        </Alert>
      ) : null}
    </form>
  )
}
