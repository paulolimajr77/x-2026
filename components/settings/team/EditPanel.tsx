'use client'
import { useTranslations } from 'next-intl'
import { useActionState, useEffect, useId, useRef, useState, useTransition } from 'react'
import { AgendaColorPicker } from '@/components/account/AgendaColorPicker'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { AgendaColorKey } from '@/lib/agenda/colors'
import { setMemberStatus, updateMember } from '@/lib/team/actions'
import {
  COUNCIL_MAX,
  COUNCIL_NUMBER_MAX,
  INITIAL_TEAM_STATE,
  JOB_TITLE_MAX,
  SPECIALTY_MAX,
  type TeamFormState,
  type TeamRole,
  type TeamRow,
} from '@/lib/team/schema'
import { CollaboratorTypeField } from './CollaboratorTypeField'
import { MemberAvatar } from './MemberAvatar'

export function EditPanel({
  member,
  roles,
  usedByOthers,
  canDeactivate,
  isSelf,
  onClose,
}: {
  member: TeamRow
  roles: TeamRole[]
  /** Cores de agenda dos outros ativos e convidados. */
  usedByOthers: AgendaColorKey[]
  /** Pessoa ativa que não é quem está logado. O servidor e o banco conferem de novo. */
  canDeactivate: boolean
  /** A ficha é de quem está logado: perfil (e, fora o Administrador(a), o tipo) só leitura. */
  isSelf: boolean
  onClose: () => void
}) {
  const t = useTranslations('team')
  const clinic = useRenderedClinic()
  const formId = useId()
  const name = member.full_name ?? member.email
  const [openedColor] = useState<AgendaColorKey>(member.agenda_color)
  const [color, setColor] = useState<AgendaColorKey>(openedColor)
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
      subtitle={t('edit.subtitle')}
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
          {/* Na própria ficha o perfil é só leitura; o valor segue no formulário por um campo
              escondido (campo desabilitado não vai). O banco recusa a troca de qualquer jeito. */}
          {isSelf ? <input type="hidden" name="roleId" value={member.role_id ?? ''} /> : null}
          <NativeSelect
            id={`${formId}-role`}
            name={isSelf ? undefined : 'roleId'}
            defaultValue={member.role_id ?? ''}
            disabled={isSelf}
            aria-describedby={isSelf ? `${formId}-own` : undefined}
            data-testid="team-edit-role"
          >
            {roles.map((r) => (
              <NativeSelectOption key={r.id} value={r.id}>
                {r.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {isSelf ? (
            <p
              id={`${formId}-own`}
              className="text-xs text-muted-foreground"
              data-testid="team-edit-own-access"
            >
              {t('edit.ownAccess')}
            </p>
          ) : null}
        </div>
        {/* Só o Administrador(a) edita a equipe: o dono-médico pode se marcar como profissional
            de saúde (aparece na agenda), então o tipo dele continua editável. */}
        <CollaboratorTypeField initial={member.collaborator_type} />
        <div className="grid gap-4 tab:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-council`}>{t('fields.council')}</Label>
            <Input
              id={`${formId}-council`}
              name="council"
              maxLength={COUNCIL_MAX}
              defaultValue={member.council ?? ''}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-number`}>{t('fields.councilNumber')}</Label>
            <Input
              id={`${formId}-number`}
              name="councilNumber"
              maxLength={COUNCIL_NUMBER_MAX}
              defaultValue={member.council_number ?? ''}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-specialty`}>{t('fields.specialty')}</Label>
          <Input
            id={`${formId}-specialty`}
            name="specialty"
            maxLength={SPECIALTY_MAX}
            defaultValue={member.specialty ?? ''}
          />
        </div>
        {/* Só vai se for mudada aqui: a pessoa pode ter escolhido outra em Meu perfil. */}
        <AgendaColorPicker
          value={color}
          onChange={setColor}
          usedByOthers={usedByOthers}
          send={color !== openedColor}
        />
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
