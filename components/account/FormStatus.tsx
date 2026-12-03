import { Alert } from '@/components/ui/alert'
import type { AccountFormState } from '@/lib/account/schema'

/** O que cada aba com formulário recebe: o id (para o botão do cabeçalho) e a ação. */
export type FormBinding = {
  id: string
  action: (data: FormData) => void
  state: AccountFormState
}

type Translate = ((key: never) => string) & { has: (key: never) => boolean }

/** Aviso do último envio da aba. */
export function formStatus({ state }: FormBinding, t: Translate) {
  if (state.status === 'saved') {
    return (
      <Alert variant="ok" role="status" data-testid="profile-saved">
        {t('saved' as never)}
      </Alert>
    )
  }
  if (state.status !== 'error') return null
  const key = `errors.${state.error ?? 'generic'}` as never
  return (
    <Alert variant="danger" role="alert" data-testid="profile-error">
      {t.has(key) ? t(key) : t('errors.generic' as never)}
    </Alert>
  )
}
