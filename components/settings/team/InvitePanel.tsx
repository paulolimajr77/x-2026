'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { inviteMember } from '@/lib/team/actions'
import {
  COLLABORATOR_TYPES,
  INITIAL_TEAM_STATE,
  JOB_TITLE_MAX,
  MESSAGE_MAX,
  type TeamFormState,
  type TeamRole,
} from '@/lib/team/schema'

const inputClass =
  'mt-1 w-full rounded-md border bg-card px-3 py-2 text-sm text-ink aria-[invalid=true]:border-destructive'
// O convite foi gravado, só o e-mail não saiu: o painel fecha e a tela avisa (Reenviar convite).
const SAVED_BUT_NOT_SENT = ['emailFailed', 'emailNotConfigured']

export function InvitePanel({
  roles,
  lastSeat,
  onClose,
  onNotice,
}: {
  roles: TeamRole[]
  lastSeat: boolean
  onClose: () => void
  onNotice: (key: string) => void
}) {
  const t = useTranslations('team')
  const formId = useId()
  const [message, setMessage] = useState('')
  const [state, formAction, pending] = useActionState<TeamFormState, FormData>(async (prev, fd) => {
    const result = await inviteMember(prev, fd)
    if (result.status === 'sent') onClose()
    else if (result.error && SAVED_BUT_NOT_SENT.includes(result.error)) {
      onNotice(result.error)
      onClose()
    }
    return result
  }, INITIAL_TEAM_STATE)

  const text = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  const fieldError = (name: string) =>
    state.fieldErrors[name] ? text(state.fieldErrors[name]) : null

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('invite.title')}
      actionLabel={pending ? t('invite.sending') : t('invite.send')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form id={formId} action={formAction} noValidate className="flex flex-col gap-5">
        {lastSeat ? (
          <p
            role="note"
            data-testid="invite-last-seat"
            className="rounded-md border border-brand/40 bg-accent px-3 py-2 text-sm text-ink"
          >
            {t('invite.lastSeat')}
          </p>
        ) : null}

        <div>
          <label htmlFor={`${formId}-email`} className="text-sm font-medium text-ink">
            {t('fields.email')}
          </label>
          <input
            id={`${formId}-email`}
            name="email"
            type="email"
            required
            maxLength={320}
            autoComplete="off"
            aria-invalid={fieldError('email') ? true : undefined}
            className={inputClass}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t('fields.emailHint')}</p>
          {fieldError('email') ? (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {fieldError('email')}
            </p>
          ) : null}
        </div>

        <div>
          <label htmlFor={`${formId}-job`} className="text-sm font-medium text-ink">
            {t('fields.jobTitle')}
          </label>
          <input
            id={`${formId}-job`}
            name="jobTitle"
            type="text"
            maxLength={JOB_TITLE_MAX}
            placeholder={t('fields.jobTitlePlaceholder')}
            aria-invalid={fieldError('jobTitle') ? true : undefined}
            className={inputClass}
          />
          {fieldError('jobTitle') ? (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {fieldError('jobTitle')}
            </p>
          ) : null}
        </div>

        <div>
          <label htmlFor={`${formId}-role`} className="text-sm font-medium text-ink">
            {t('fields.role')}
          </label>
          <select
            id={`${formId}-role`}
            name="roleId"
            required
            defaultValue=""
            aria-invalid={fieldError('roleId') ? true : undefined}
            className={inputClass}
          >
            <option value="" disabled>
              {t('fields.rolePlaceholder')}
            </option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted-foreground">{t('fields.roleHint')}</p>
          {fieldError('roleId') ? (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {fieldError('roleId')}
            </p>
          ) : null}
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-ink">{t('fields.collaboratorType')}</legend>
          <div className="mt-2 flex flex-col gap-2">
            {COLLABORATOR_TYPES.map((type, i) => (
              <label key={type} className="flex items-start gap-2 rounded-md border p-3 text-sm">
                <input
                  type="radio"
                  name="collaboratorType"
                  value={type}
                  defaultChecked={i === 0}
                  data-testid={`type-${type}`}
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

        <div>
          <label htmlFor={`${formId}-msg`} className="text-sm font-medium text-ink">
            {t('fields.message')}
          </label>
          <textarea
            id={`${formId}-msg`}
            name="message"
            rows={3}
            maxLength={MESSAGE_MAX}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t('fields.messagePlaceholder')}
            className={inputClass}
          />
          <p className="mt-1 text-right text-xs text-muted-foreground">
            {t('fields.messageCount', { count: message.length })}
          </p>
        </div>

        {state.status === 'error' && state.error && state.error !== 'invalidValue' ? (
          <p role="alert" data-testid="invite-error" className="text-sm text-destructive">
            {text(state.error)}
          </p>
        ) : null}
      </form>
    </SidePanel>
  )
}
