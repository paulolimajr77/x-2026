'use client'
import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { AgendaColorDot } from '@/components/account/AgendaColorDot'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { AgendaColorKey } from '@/lib/agenda/colors'
import { inviteMember } from '@/lib/team/actions'
import {
  INITIAL_TEAM_STATE,
  JOB_TITLE_MAX,
  MESSAGE_MAX,
  type TeamFormState,
  type TeamRole,
} from '@/lib/team/schema'
import { CollaboratorTypeField } from './CollaboratorTypeField'
import { RoleField, useRoleByType } from './RoleField'

// O convite foi gravado, só o e-mail não saiu: o painel fecha e a tela avisa (Reenviar convite).
const SAVED_BUT_NOT_SENT = ['emailFailed', 'emailNotConfigured']

export function InvitePanel({
  roles,
  canEditRoles,
  lastSeat,
  nextColor,
  nextColorUnused,
  onClose,
  onNotice,
}: {
  roles: TeamRole[]
  canEditRoles: boolean
  lastSeat: boolean
  /** Cor que o banco vai escolher sozinho (a menos usada da clínica). */
  nextColor: AgendaColorKey
  nextColorUnused: boolean
  onClose: () => void
  onNotice: (key: string) => void
}) {
  const t = useTranslations('team')
  const clinic = useRenderedClinic()
  const formId = useId()
  // Os campos são controlados: um envio recusado não apaga o que a pessoa digitou.
  const [email, setEmail] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [message, setMessage] = useState('')
  const access = useRoleByType(roles, { type: 'administrative', roleId: '' })
  const [state, formAction, pending] = useActionState<TeamFormState, FormData>(async (prev, fd) => {
    const result = await inviteMember(clinic, prev, fd)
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
  const errorLine = (name: string) =>
    fieldError(name) ? (
      <p role="alert" className="text-xs text-destructive">
        {fieldError(name)}
      </p>
    ) : null

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('invite.title')}
      subtitle={t('title')}
      actionLabel={pending ? t('invite.sending') : t('invite.send')}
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
        {lastSeat ? (
          <Alert variant="warn" role="note" data-testid="invite-last-seat">
            <TriangleAlert aria-hidden="true" />
            <AlertDescription>{t('invite.lastSeat')}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-email`}>{t('fields.email')}</Label>
          <Input
            id={`${formId}-email`}
            name="email"
            type="email"
            required
            maxLength={320}
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={fieldError('email') ? true : undefined}
          />
          <p className="text-xs text-muted-foreground">{t('fields.emailHint')}</p>
          {errorLine('email')}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-job`}>{t('fields.jobTitle')}</Label>
          <Input
            id={`${formId}-job`}
            name="jobTitle"
            type="text"
            maxLength={JOB_TITLE_MAX}
            placeholder={t('fields.jobTitlePlaceholder')}
            value={jobTitle}
            onChange={(e) => setJobTitle(e.target.value)}
            aria-invalid={fieldError('jobTitle') ? true : undefined}
          />
          {errorLine('jobTitle')}
        </div>

        <CollaboratorTypeField initial="administrative" onChange={access.changeType} />
        {access.type === 'health_professional' ? (
          <Alert variant="ok" role="note" data-testid="invite-color">
            <AgendaColorDot color={nextColor} />
            <AlertDescription>
              {t(nextColorUnused ? 'invite.colorUnused' : 'invite.colorLeastUsed')}
            </AlertDescription>
          </Alert>
        ) : null}

        <RoleField
          selection={access}
          canEditRoles={canEditRoles}
          error={fieldError('roleId')}
          hint={t('fields.roleHint')}
        />

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-msg`}>{t('fields.message')}</Label>
          <Textarea
            id={`${formId}-msg`}
            name="message"
            rows={3}
            maxLength={MESSAGE_MAX}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t('fields.messagePlaceholder')}
          />
          <p className="text-right text-xs text-muted-foreground">
            {t('fields.messageCount', { count: message.length })}
          </p>
        </div>

        {state.status === 'error' && state.error && state.error !== 'invalidValue' ? (
          <Alert variant="danger" data-testid="invite-error">
            {text(state.error)}
          </Alert>
        ) : null}
      </form>
    </SidePanel>
  )
}
