'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { inviteAdmin, type AdminFormState } from '@/lib/admin/actions'

const INITIAL: AdminFormState = { error: null }

export function InviteAdminForm({ orgId }: { orgId: string }) {
  const t = useTranslations('admin')
  const id = useId()
  const [state, action, pending] = useActionState(inviteAdmin.bind(null, orgId), INITIAL)

  return (
    <form action={action} onSubmit={keepValues(action)} className="flex flex-wrap items-end gap-3">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
        <Label htmlFor={id}>{t('detail.inviteTitle')}</Label>
        <Input id={id} type="email" name="adminEmail" required />
      </div>
      <Button type="submit" disabled={pending}>
        {t('detail.invite')}
      </Button>
      {state.error ? (
        <Alert variant="danger" className="w-full">
          {t(`errors.${state.error as 'generic'}`)}
        </Alert>
      ) : null}
    </form>
  )
}
