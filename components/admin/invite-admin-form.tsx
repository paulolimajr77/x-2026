'use client'
import { useTranslations } from 'next-intl'
import { useActionState } from 'react'
import { inviteAdmin, type AdminFormState } from '@/lib/admin/actions'

const INITIAL: AdminFormState = { error: null }

export function InviteAdminForm({ orgId }: { orgId: string }) {
  const t = useTranslations('admin')
  const [state, action, pending] = useActionState(inviteAdmin.bind(null, orgId), INITIAL)

  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t('detail.inviteTitle')}
        <input
          type="email"
          name="adminEmail"
          required
          className="rounded-md border bg-background px-3 py-2"
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
      >
        {t('detail.invite')}
      </button>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-destructive">
          {t(`errors.${state.error as 'generic'}`)}
        </p>
      ) : null}
    </form>
  )
}
