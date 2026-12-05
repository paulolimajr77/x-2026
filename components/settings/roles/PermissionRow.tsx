'use client'
import { Lock } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { PERMISSIONS, type PermissionKey, type PermissionScope } from '@/lib/permissions/catalog'
import {
  limitsDependents,
  lockReason,
  maxScope,
  setLevel,
  setScope,
  toggle,
  type GrantState,
} from '@/lib/permissions/matrix'
import { cn } from '@/lib/utils'

type Option = { value: string; label: string; disabled?: boolean }

/** Controle segmentado: uma faixa suave com uma opção escolhida. */
function Segmented({
  label,
  value,
  options,
  disabled,
  onChange,
  testId,
}: {
  label: string
  value: string
  options: Option[]
  disabled: boolean
  onChange: (value: string) => void
  testId: string
}) {
  return (
    <ToggleGroup
      type="single"
      spacing={0.5}
      value={value}
      // Tocar na opção já escolhida não a desmarca.
      onValueChange={(next) => (next ? onChange(next) : undefined)}
      disabled={disabled}
      aria-label={label}
      data-testid={testId}
      className="max-w-full flex-wrap bg-muted p-[3px]"
    >
      {options.map((o) => (
        <ToggleGroupItem
          key={o.value}
          value={o.value}
          variant="segment"
          disabled={o.disabled}
          className="h-[34px] min-w-0 px-[13px] max-desk:h-11"
        >
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** Uma permissão da matriz: nome, aviso de trava, alcance ou nível e o interruptor. */
export function PermissionRow({
  permission,
  state,
  mine,
  readOnly,
  onChange,
}: {
  permission: PermissionKey
  state: GrantState
  mine: ReadonlyMap<PermissionKey, unknown>
  readOnly: boolean
  onChange: (next: GrantState) => void
}) {
  const t = useTranslations('roles')
  const tp = useTranslations('permissions')
  const ts = useTranslations('permissionScopes')
  const tl = useTranslations('permissionLevels')
  const labelId = useId()
  const noteId = useId()
  const def = PERMISSIONS[permission]
  const levels = def.levels as readonly string[] | null
  const grant = state[permission]
  const on = Boolean(grant)
  const name = tp(permission as never)
  const names = (keys: readonly string[]) => keys.map((k) => tp(k as never)).join(', ')

  const lock = readOnly ? null : lockReason(permission, state, mine)
  const restricted = !readOnly && def.restricted && !mine.has(permission)
  // Trava só impede LIGAR: o que o perfil já tem pode ser desligado.
  const blocked = !on && lock !== null
  const showScope = on && def.hasScope
  const teamBlocked = showScope && !readOnly && maxScope(state, permission) === 'own'
  // Um aviso só, em quem manda: "só os meus" aqui limita as que dependem desta.
  const limits =
    showScope &&
    !readOnly &&
    grant?.scope === 'own' &&
    !teamBlocked &&
    limitsDependents(state, permission)
  const note = restricted
    ? t('lock.restricted')
    : lock?.kind === 'dependency' && !on
      ? t('lock.dependency', { names: names(lock.needs) })
      : limits
        ? t('lock.limitsDependents', { scope: ts('own') })
        : // "Só os meus" de pacientes não é óbvio: a linha explica.
          permission === 'patients.view' && showScope
          ? t('patientsScopeHelp')
          : null

  const scope = showScope ? (
    <Segmented
      label={t('scopeLabel', { name })}
      testId={`scope-${permission}`}
      value={grant?.scope ?? 'team'}
      disabled={readOnly}
      options={(['own', 'team'] as const).map((value) => ({
        value,
        label: ts(value),
        disabled: value === 'team' && teamBlocked,
      }))}
      onChange={(value) => onChange(setScope(state, permission, value as PermissionScope))}
    />
  ) : null

  return (
    <div
      className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3.5 gap-y-2.5 border-t py-2.5"
      data-testid={`perm-${permission}`}
    >
      <div className={cn('min-w-0 flex-1', (levels || showScope) && 'basis-full')}>
        <p id={labelId} className="break-words">
          {name}
        </p>
        {note ? (
          <p id={noteId} className="mt-0.5 flex gap-1.5 text-xs text-muted-foreground">
            {restricted ? <Lock aria-hidden="true" className="mt-0.5 size-3 flex-none" /> : null}
            <span className="min-w-0 break-words">{note}</span>
          </p>
        ) : null}
      </div>
      {levels ? (
        <>
          <Segmented
            label={t('levelLabel', { name })}
            testId={`level-${permission}`}
            value={grant?.level ?? 'none'}
            disabled={readOnly}
            options={levels.map((value) => ({
              value,
              label: tl(value as never),
              disabled: value !== 'none' && blocked,
            }))}
            onChange={(value) => onChange(setLevel(state, permission, value))}
          />
          {scope ? <div className="basis-full">{scope}</div> : null}
        </>
      ) : (
        <>
          {scope}
          <Switch
            className="ml-auto"
            checked={on}
            disabled={readOnly || blocked}
            aria-labelledby={labelId}
            aria-describedby={note ? noteId : undefined}
            onCheckedChange={(next) => onChange(toggle(state, permission, next))}
          />
        </>
      )}
    </div>
  )
}
