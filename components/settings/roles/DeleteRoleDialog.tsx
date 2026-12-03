'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { deleteRole } from '@/lib/roles/actions'

/** Confirmação de exclusão. Deu certo, a ação volta à lista; recusa aparece aqui. */
export function DeleteRoleDialog({
  roleId,
  name,
  onClose,
}: {
  roleId: string
  name: string
  onClose: () => void
}) {
  const t = useTranslations('roles')
  const ts = useTranslations('shell')
  const clinic = useRenderedClinic()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <CenterDialog
      title={t('confirm.title')}
      testId="role-delete-dialog"
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {ts('cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="role-delete-confirm"
            disabled={pending}
            onClick={() => {
              setError(null)
              startTransition(async () => {
                const result = await deleteRole(clinic, roleId)
                if (result?.error) setError(result.error)
              })
            }}
          >
            {pending ? t('confirm.working') : t('confirm.yes')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="break-words">{t('confirm.body', { name })}</p>
        {error ? (
          <Alert variant="danger" role="alert" data-testid="role-delete-error">
            {t(`errors.${error}` as never)}
          </Alert>
        ) : null}
      </div>
    </CenterDialog>
  )
}
