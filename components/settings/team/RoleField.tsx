'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useId, useState, type ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { keepRoleOnTypeChange, rolesForType, selectedRole } from '@/lib/team/role-fit'
import type { CollaboratorType, TeamRole } from '@/lib/team/schema'

/**
 * Tipo de colaborador e perfil escolhidos juntos: quando o tipo muda e o perfil deixa de servir,
 * a escolha é limpa e a tela diz qual saiu.
 */
export function useRoleByType(
  roles: TeamRole[],
  initial: { type: CollaboratorType; roleId: string },
  /** Perfil só de leitura (a própria ficha): nada é filtrado nem limpo. */
  fixed = false,
) {
  const [type, setType] = useState(initial.type)
  const [roleId, setRoleId] = useState(initial.roleId)
  const [dropped, setDropped] = useState<string | null>(null)
  const options = fixed ? roles : rolesForType(roles, type)
  return {
    type,
    // O perfil pode sair da lista em outra aba: a tela nunca escolhe outro sozinha.
    roleId: fixed ? roleId : selectedRole(roleId, options),
    dropped,
    options,
    choose(next: string) {
      setRoleId(next)
      setDropped(null)
    },
    changeType(next: CollaboratorType) {
      setType(next)
      const chosen = roles.find((r) => r.id === roleId)
      const leaves =
        !fixed && !!chosen && !chosen.isProtected && !keepRoleOnTypeChange(chosen.audience, next)
      if (leaves) setRoleId('')
      setDropped(leaves ? chosen.name : null)
    },
  }
}

/** "Perfil de acesso": só os perfis que servem ao tipo escolhido. */
export function RoleField({
  selection,
  canEditRoles,
  readOnly = false,
  error = null,
  hint,
  testId,
}: {
  selection: ReturnType<typeof useRoleByType>
  /** Mostra o link para Perfis de acesso quando não há perfil para o tipo. */
  canEditRoles: boolean
  readOnly?: boolean
  error?: string | null
  hint?: ReactNode
  testId?: string
}) {
  const t = useTranslations('team')
  const id = useId()
  const { type, roleId, options, dropped } = selection
  const typeName = t(`collaborator.${type}.label`)

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t('fields.role')}</Label>
      {/* Só de leitura, o valor segue no formulário por um campo escondido (campo desabilitado
          não vai). O banco recusa a troca de qualquer jeito. */}
      {readOnly ? <input type="hidden" name="roleId" value={roleId} /> : null}
      <NativeSelect
        id={id}
        name={readOnly ? undefined : 'roleId'}
        required={!readOnly}
        value={roleId}
        onChange={(e) => selection.choose(e.target.value)}
        disabled={readOnly}
        aria-describedby={hint ? `${id}-hint` : undefined}
        aria-invalid={error ? true : undefined}
        data-testid={testId}
      >
        <NativeSelectOption value="" disabled>
          {t('fields.rolePlaceholder')}
        </NativeSelectOption>
        {options.map((r) => (
          <NativeSelectOption key={r.id} value={r.id}>
            {r.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {dropped ? (
        <Alert variant="warn" role="status" data-testid="role-type-mismatch">
          <AlertDescription className="break-words">
            {t('fields.roleMismatch', { name: dropped, type: typeName })}
          </AlertDescription>
        </Alert>
      ) : null}
      {options.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="role-none-for-type">
          {t.rich('fields.noRoleForType', {
            type: typeName,
            link: (chunks) =>
              canEditRoles ? (
                <Link href="/configuracoes/perfis" className="font-bold underline">
                  {chunks}
                </Link>
              ) : (
                chunks
              ),
          })}
        </p>
      ) : null}
      {hint ? (
        <p
          id={`${id}-hint`}
          className="text-xs text-muted-foreground"
          data-testid={readOnly ? 'team-edit-own-access' : undefined}
        >
          {hint}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
