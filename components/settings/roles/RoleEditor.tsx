'use client'
import { Check, Lock } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useMemo, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { MoreMenu, type MoreMenuItem } from '@/components/layout/MoreMenu'
import { PageHeader } from '@/components/layout/PageHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { toGrants, type GrantState } from '@/lib/permissions/matrix'
import { saveRole } from '@/lib/roles/actions'
import {
  INITIAL_ROLE_STATE,
  ROLE_DESCRIPTION_MAX,
  ROLE_NAME_MAX,
  type RoleFormState,
} from '@/lib/roles/schema'
import { ROLE_AUDIENCES, type RoleAudience } from '@/lib/team/role-fit'
import { DeleteRoleDialog } from './DeleteRoleDialog'
import { PermissionMatrix } from './PermissionMatrix'

const LIST = '/configuracoes/perfis'

export type RoleEditorProps = {
  /** Nulo = perfil novo. */
  roleId: string | null
  /** Nome gravado (título da página); vazio em perfil novo. */
  savedName: string
  initial: { name: string; description: string; audience: RoleAudience; state: GrantState }
  /** Motivo de a tela ser só de leitura; nulo = pode gravar. */
  readOnly: 'protected' | 'noPermission' | null
  canEdit: boolean
  /** Permissões do usuário da sessão (para o cadeado das restritas). */
  mine: PermissionKey[]
  /** Perfil novo aberto como cópia de outro. */
  copy?: { source: string; dropped: number }
}

/** Criar, alterar ou consultar um perfil: nome, descrição e a matriz de acessos. */
export function RoleEditor({
  roleId,
  savedName,
  initial,
  readOnly,
  canEdit,
  mine,
  copy,
}: RoleEditorProps) {
  const t = useTranslations('roles')
  const nav = useTranslations('settingsNav')
  const ts = useTranslations('shell')
  const clinic = useRenderedClinic()
  const formId = useId()
  const nameId = useId()
  const descriptionId = useId()
  const audienceId = useId()
  // Estado controlado: uma recusa do servidor não apaga o que foi escolhido.
  const [name, setName] = useState(initial.name)
  const [description, setDescription] = useState(initial.description)
  const [audience, setAudience] = useState(initial.audience)
  const [state, setState] = useState(initial.state)
  const [deleting, setDeleting] = useState(false)
  const [result, dispatch, pending] = useActionState<RoleFormState, FormData>(
    // Deu certo, a ação redireciona e não devolve estado.
    async (prev, fd) => (await saveRole(clinic, roleId, prev, fd)) ?? prev,
    INITIAL_ROLE_STATE,
  )
  const mineMap = useMemo(() => new Map(mine.map((key) => [key, true])), [mine])
  const locked = readOnly !== null
  const errorText = (code: string) =>
    t(`errors.${code}` as never, { count: result.count ?? 0 } as never)
  const nameError = result.fieldErrors.name
  const descriptionError = result.fieldErrors.description

  const menu: MoreMenuItem[] =
    roleId && canEdit
      ? [
          {
            key: 'duplicate',
            label: t('actions.duplicate'),
            description: t('actions.duplicateHint'),
            href: `${LIST}/novo?from=${roleId}`,
          },
          ...(readOnly === null
            ? [
                {
                  key: 'delete',
                  label: t('actions.delete'),
                  description: t('actions.deleteHint'),
                  onSelect: () => setDeleting(true),
                },
              ]
            : []),
        ]
      : []

  return (
    <>
      <PageHeader
        breadcrumb={`${nav('title')} / ${nav('team')} / ${t('crumb')}`}
        title={roleId ? t('editTitle', { name: savedName }) : t('new')}
        subtitle={readOnly ? undefined : roleId ? t('editSubtitle') : t('newSubtitle')}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={LIST} data-testid="role-cancel">
                {locked ? t('actions.back') : ts('cancel')}
              </Link>
            </Button>
            {locked ? null : (
              <Button type="submit" form={formId} disabled={pending} data-testid="role-save">
                <Check aria-hidden="true" />
                {pending ? t('actions.saving') : roleId ? t('actions.save') : t('actions.create')}
              </Button>
            )}
            <MoreMenu items={menu} />
          </>
        }
      />
      <div className="flex flex-col gap-[18px]">
        {readOnly ? (
          <Alert role="status" data-testid="role-readonly" className="has-[>svg]:gap-x-3">
            <Lock aria-hidden="true" />
            <span>{t(readOnly === 'protected' ? 'protectedNotice' : 'readOnlyNotice')}</span>
          </Alert>
        ) : null}
        {copy ? (
          <Alert variant="warn" role="status" data-testid="role-copy-notice">
            <p className="break-words">{t('duplicateNotice', { name: copy.source })}</p>
            {copy.dropped > 0 ? <p>{t('duplicateDropped', { count: copy.dropped })}</p> : null}
          </Alert>
        ) : null}
        {result.error ? (
          <Alert variant="danger" role="alert" data-testid="role-error">
            {errorText(nameError ?? descriptionError ?? result.error)}
          </Alert>
        ) : null}
        <form id={formId} action={dispatch} onSubmit={keepValues(dispatch)}>
          <input type="hidden" name="grants" value={JSON.stringify(toGrants(state))} />
          <input type="hidden" name="audience" value={audience} />
          <Card>
            <CardContent className="grid gap-3 desk:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-[5px]">
                <Label htmlFor={nameId}>{t('fields.name')}</Label>
                <Input
                  id={nameId}
                  name="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('fields.namePlaceholder')}
                  maxLength={ROLE_NAME_MAX}
                  required
                  autoComplete="off"
                  disabled={locked}
                  aria-invalid={Boolean(nameError)}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-[5px]">
                <Label htmlFor={descriptionId}>{t('fields.description')}</Label>
                <Input
                  id={descriptionId}
                  name="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={locked ? undefined : t('fields.descriptionPlaceholder')}
                  maxLength={ROLE_DESCRIPTION_MAX}
                  autoComplete="off"
                  disabled={locked}
                  aria-invalid={Boolean(descriptionError)}
                />
                {locked ? null : (
                  <p className="text-right text-xs text-muted-foreground">
                    {t('fields.descriptionCount', { count: description.length })}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-[5px] desk:col-span-2">
                <span id={`${audienceId}-label`} className="text-sm font-medium">
                  {t('fields.audience')}
                </span>
                {/* O perfil protegido é sempre "Ambos" (e a tela dele é só de leitura). */}
                <ToggleGroup
                  type="single"
                  variant="segment"
                  spacing={1}
                  value={audience}
                  disabled={locked}
                  // Clicar na opção marcada não a desmarca.
                  onValueChange={(next) => next && setAudience(next as RoleAudience)}
                  aria-labelledby={`${audienceId}-label`}
                  aria-describedby={`${audienceId}-hint`}
                  data-testid="role-audience"
                  className="w-full flex-wrap bg-muted p-1 desk:w-fit"
                >
                  {ROLE_AUDIENCES.map((option) => (
                    <ToggleGroupItem
                      key={option}
                      value={option}
                      data-testid={`audience-${option}`}
                      className="min-w-max flex-1 max-desk:min-w-max"
                    >
                      {t(`audience.${option}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <p id={`${audienceId}-hint`} className="text-xs text-muted-foreground">
                  {t('fields.audienceHint')}
                </p>
              </div>
            </CardContent>
          </Card>
        </form>
        <PermissionMatrix state={state} mine={mineMap} readOnly={locked} onChange={setState} />
      </div>
      {deleting && roleId ? (
        <DeleteRoleDialog roleId={roleId} name={savedName} onClose={() => setDeleting(false)} />
      ) : null}
    </>
  )
}
