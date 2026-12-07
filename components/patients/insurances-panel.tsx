'use client'
// "Gerenciar convênios" (doc 12 §16d): só o nome. Editar e inativar; nada se apaga.
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { RowMenu } from '@/components/layout/RowMenu'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { addInsurance, renameInsurance, setInsuranceActive } from '@/lib/patients/actions'
import {
  INITIAL_LIST_STATE,
  LIST_NAME_MAX,
  type Insurance,
  type ListFormState,
} from '@/lib/patients/schema'

/** Novo (sem item) ou edição do nome. */
function NameForm({ item, onClose }: { item: Insurance | null; onClose: () => void }) {
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  const id = useId()
  const [name, setName] = useState(item?.name ?? '')
  const [state, action, pending] = useActionState<ListFormState, FormData>(async (prev, form) => {
    const result = item
      ? await renameInsurance(clinic, item.id, prev, form)
      : await addInsurance(clinic, prev, form)
    if (result.ok) onClose()
    return result
  }, INITIAL_LIST_STATE)
  return (
    <form
      action={action}
      onSubmit={keepValues(action)}
      noValidate
      className="flex flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <Field>
        <FieldLabel htmlFor={id}>{t('insurances.name')}</FieldLabel>
        <Input
          id={id}
          name="name"
          maxLength={LIST_NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <FieldDescription>
          {t('insurances.counter', { count: name.length, max: LIST_NAME_MAX })}
        </FieldDescription>
      </Field>
      {state.error ? <Alert variant="danger">{t(`errors.${state.error}` as never)}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('insurances.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {item ? t('insurances.saveChanges') : t('insurances.save')}
        </Button>
      </div>
    </form>
  )
}

export function InsurancesPanel({
  insurances,
  onClose,
}: {
  insurances: Insurance[]
  onClose: () => void
}) {
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  // 'new', o id em edição ou nada.
  const [editing, setEditing] = useState<string | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const [confirming, setConfirming] = useState<{ insurance: Insurance; active: boolean } | null>(
    null,
  )
  const tc = useTranslations('confirmations')

  const setActive = (id: string, active: boolean) =>
    startTransition(async () => {
      const result = await setInsuranceActive(clinic, id, active)
      setError(result.error)
    })

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('insurances.title')}
      subtitle={t('insurances.subtitle')}
      actionLabel={t('insurances.new')}
      onAction={() => setEditing('new')}
      actionDisabled={editing === 'new'}
    >
      <div className="flex flex-col gap-3" data-testid="insurances-panel">
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        {editing === 'new' ? <NameForm item={null} onClose={() => setEditing(null)} /> : null}
        {confirming ? (
          <ConfirmDialog
            testId="insurance-confirm"
            returnFocusLabel={t('insurances.menu', { name: confirming.insurance.name })}
            title={
              confirming.active ? tc('insuranceDeactivate.title') : tc('insuranceRestore.title')
            }
            description={tc(
              confirming.active ? 'insuranceDeactivate.text' : 'insuranceRestore.text',
              { name: confirming.insurance.name },
            )}
            confirmLabel={
              confirming.active ? tc('insuranceDeactivate.yes') : tc('insuranceRestore.yes')
            }
            pending={pending}
            onClose={() => setConfirming(null)}
            onConfirm={() => {
              setActive(confirming.insurance.id, !confirming.active)
              setConfirming(null)
            }}
          />
        ) : null}
        <ul aria-label={t('insurances.list')} className="flex flex-col gap-2">
          {insurances.map((item) =>
            editing === item.id ? (
              <li key={item.id}>
                <NameForm item={item} onClose={() => setEditing(null)} />
              </li>
            ) : (
              <li
                key={item.id}
                className="flex min-h-14 items-center justify-between gap-2 rounded-lg border bg-card py-1.5 pr-1.5 pl-3"
              >
                <span className="min-w-0 font-semibold break-words">{item.name}</span>
                <span className="flex items-center gap-2">
                  {item.active ? null : <Badge variant="neutral">{t('insurances.inactive')}</Badge>}
                  <RowMenu
                    label={t('insurances.menu', { name: item.name })}
                    testId="insurance-menu"
                    open={menu === item.id}
                    onOpenChange={(open) => setMenu(open ? item.id : null)}
                  >
                    <DropdownMenuItem onSelect={() => setEditing(item.id)}>
                      {t('insurances.edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant={item.active ? 'destructive' : 'default'}
                      disabled={pending}
                      onSelect={() =>
                        item.active
                          ? setConfirming({ insurance: item, active: true })
                          : setConfirming({ insurance: item, active: false })
                      }
                    >
                      {item.active ? t('insurances.deactivate') : t('insurances.reactivate')}
                    </DropdownMenuItem>
                  </RowMenu>
                </span>
              </li>
            ),
          )}
        </ul>
      </div>
    </SidePanel>
  )
}
