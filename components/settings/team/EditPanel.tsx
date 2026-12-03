'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useEffect, useId, useRef, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { setMemberStatus, updateMember } from '@/lib/team/actions'
import {
  INITIAL_TEAM_STATE,
  JOB_TITLE_MAX,
  type TeamFormState,
  type TeamMember,
  type TeamRole,
} from '@/lib/team/schema'
import { CollaboratorTypeField } from './CollaboratorTypeField'
import { MemberAvatar } from './MemberAvatar'

export function EditPanel({
  member,
  roles,
  canDeactivate,
  onClose,
}: {
  member: TeamMember
  roles: TeamRole[]
  /** Pessoa ativa que não é quem está logado. O servidor e o banco conferem de novo. */
  canDeactivate: boolean
  onClose: () => void
}) {
  const t = useTranslations('team')
  const clinic = useRenderedClinic()
  const formId = useId()
  const name = member.full_name ?? member.email
  const [confirming, setConfirming] = useState(false)
  const [deactivateError, setDeactivateError] = useState<string | null>(null)
  const [deactivating, startTransition] = useTransition()
  const openerRef = useRef<HTMLButtonElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)

  // A confirmação abre com o foco no "não"; desistir devolve o foco a "Inativar pessoa".
  useEffect(() => {
    if (confirming) keepRef.current?.focus()
    else if (wasConfirming.current) openerRef.current?.focus()
    wasConfirming.current = confirming
  }, [confirming])
  const [state, formAction, pending] = useActionState<TeamFormState, FormData>(async (prev, fd) => {
    const result = await updateMember(clinic, member.membership_id, prev, fd)
    if (result.status === 'saved') onClose()
    return result
  }, INITIAL_TEAM_STATE)
  const text = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')

  const deactivate = () =>
    startTransition(async () => {
      const result = await setMemberStatus(clinic, member.membership_id, 'inactive')
      if (result.status === 'error') setDeactivateError(result.error ?? 'generic')
      else onClose()
    })

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('edit.title')}
      subtitle={t('title')}
      actionLabel={pending ? t('edit.saving') : t('edit.save')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form
        id={formId}
        action={formAction}
        onSubmit={keepValues(formAction)}
        noValidate
        className="flex flex-col gap-4"
      >
        <div className="flex min-w-0 items-center gap-3 py-1">
          <MemberAvatar name={name} className="size-16 text-lg" />
          <div className="min-w-0">
            <p className="font-bold break-words">{name}</p>
            {member.full_name ? (
              <p className="text-xs break-all text-muted-foreground">{member.email}</p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-job`}>{t('fields.jobTitle')}</Label>
          <Input
            id={`${formId}-job`}
            name="jobTitle"
            type="text"
            maxLength={JOB_TITLE_MAX}
            defaultValue={member.job_title ?? ''}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-role`}>{t('fields.role')}</Label>
          <NativeSelect id={`${formId}-role`} name="roleId" defaultValue={member.role_id ?? ''}>
            {roles.map((r) => (
              <NativeSelectOption key={r.id} value={r.id}>
                {r.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <CollaboratorTypeField initial={member.collaborator_type} />
        {state.status === 'error' && state.error ? (
          <Alert variant="danger" data-testid="edit-error">
            {text(state.error)}
          </Alert>
        ) : null}
      </form>

      {canDeactivate ? (
        <div className="mt-5 flex flex-col items-start gap-3">
          {confirming ? (
            <Alert variant="danger" role="group" aria-label={t('edit.deactivate')}>
              <AlertDescription>
                <p>{t('actions.deactivateConfirm', { name })}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={deactivating}
                    data-testid="team-edit-deactivate-yes"
                    onClick={deactivate}
                  >
                    {t('actions.deactivateYes')}
                  </Button>
                  <Button
                    ref={keepRef}
                    type="button"
                    variant="outline"
                    onClick={() => setConfirming(false)}
                  >
                    {t('actions.deactivateNo')}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          ) : (
            <Button
              ref={openerRef}
              type="button"
              variant="destructive"
              data-testid="team-edit-deactivate"
              onClick={() => {
                setDeactivateError(null)
                setConfirming(true)
              }}
            >
              {t('edit.deactivate')}
            </Button>
          )}
          {deactivateError ? <Alert variant="danger">{text(deactivateError)}</Alert> : null}
        </div>
      ) : null}
    </SidePanel>
  )
}
