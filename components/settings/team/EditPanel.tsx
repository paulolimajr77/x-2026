'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { updateMember } from '@/lib/team/actions'
import {
  COLLABORATOR_TYPES,
  INITIAL_TEAM_STATE,
  JOB_TITLE_MAX,
  type TeamFormState,
  type TeamMember,
  type TeamRole,
} from '@/lib/team/schema'

const inputClass = 'mt-1 w-full rounded-md border bg-card px-3 py-2 text-sm text-ink'

export function EditPanel({
  member,
  roles,
  onClose,
}: {
  member: TeamMember
  roles: TeamRole[]
  onClose: () => void
}) {
  const t = useTranslations('team')
  const formId = useId()
  const [state, formAction, pending] = useActionState<TeamFormState, FormData>(async (prev, fd) => {
    const result = await updateMember(member.membership_id, prev, fd)
    if (result.status === 'saved') onClose()
    return result
  }, INITIAL_TEAM_STATE)
  const text = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('edit.title')}
      actionLabel={pending ? t('edit.saving') : t('edit.save')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form id={formId} action={formAction} noValidate className="flex flex-col gap-5">
        <p className="text-sm text-ink">{member.email}</p>
        <div>
          <label htmlFor={`${formId}-job`} className="text-sm font-medium text-ink">
            {t('fields.jobTitle')}
          </label>
          <input
            id={`${formId}-job`}
            name="jobTitle"
            type="text"
            maxLength={JOB_TITLE_MAX}
            defaultValue={member.job_title ?? ''}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-role`} className="text-sm font-medium text-ink">
            {t('fields.role')}
          </label>
          <select
            id={`${formId}-role`}
            name="roleId"
            defaultValue={member.role_id ?? ''}
            className={inputClass}
          >
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-ink">{t('fields.collaboratorType')}</legend>
          <div className="mt-2 flex flex-col gap-2">
            {COLLABORATOR_TYPES.map((type) => (
              <label key={type} className="flex items-start gap-2 rounded-md border p-3 text-sm">
                <input
                  type="radio"
                  name="collaboratorType"
                  value={type}
                  defaultChecked={member.collaborator_type === type}
                  className="mt-1"
                />
                <span>
                  <span className="block font-medium text-ink">
                    {t(`collaborator.${type}.label`)}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {t(`collaborator.${type}.hint`)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {state.status === 'error' && state.error ? (
          <p role="alert" data-testid="edit-error" className="text-sm text-destructive">
            {text(state.error)}
          </p>
        ) : null}
      </form>
    </SidePanel>
  )
}
