'use client'
// "Gerenciar categorias" (doc 12 §48): lista, nova, renomear e arquivar. Nada se apaga.
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { RowMenu } from '@/components/layout/RowMenu'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { addCategory, renameCategory, setCategoryArchived } from '@/lib/finance/actions'
import {
  CATEGORY_NAME_MAX,
  INITIAL_FINANCE_STATE,
  type EntryKind,
  type FinanceState,
} from '@/lib/finance/schema'
import { useFinanceText, type CategoryOption } from './shared'

/** Nova (sem categoria) ou mudança de nome. */
function NameForm({
  kind,
  category,
  onClose,
}: {
  kind: EntryKind
  category: CategoryOption | null
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { categoryLabel, message } = useFinanceText()
  const clinic = useRenderedClinic()
  const id = useId()
  const [name, setName] = useState(category ? categoryLabel(category) : '')
  const [state, action, pending] = useActionState<FinanceState, FormData>(async (prev, form) => {
    const result = category
      ? await renameCategory(clinic, category.id, prev, form)
      : await addCategory(clinic, kind, prev, form)
    if (result.ok) onClose()
    return result
  }, INITIAL_FINANCE_STATE)
  return (
    <form
      action={action}
      onSubmit={keepValues(action)}
      noValidate
      className="flex flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <Field>
        <FieldLabel htmlFor={id}>{t('categories.name')}</FieldLabel>
        <Input
          id={id}
          name="name"
          maxLength={CATEGORY_NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <FieldDescription>
          {t('categories.counter', { count: name.length, max: CATEGORY_NAME_MAX })}
        </FieldDescription>
      </Field>
      {state.error ? <Alert variant="danger">{message(state.error)}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('categories.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('categories.save')}
        </Button>
      </div>
    </form>
  )
}

export function CategoriesPanel({
  kind,
  categories,
  onClose,
}: {
  kind: EntryKind
  categories: CategoryOption[]
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { categoryLabel, message } = useFinanceText()
  const clinic = useRenderedClinic()
  // 'new', o id em edição ou nada.
  const [editing, setEditing] = useState<string | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [confirming, setConfirming] = useState<{
    category: CategoryOption
    archived: boolean
  } | null>(null)
  const tc = useTranslations('confirmations')

  const setArchived = (id: string, archived: boolean) =>
    startTransition(async () => {
      const result = await setCategoryArchived(clinic, id, archived)
      setError(result.error)
    })

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t(kind === 'income' ? 'categories.titleIncome' : 'categories.titleExpense')}
      subtitle={t('categories.subtitle')}
      actionLabel={t('categories.new')}
      onAction={() => setEditing('new')}
      actionDisabled={editing === 'new'}
    >
      <div className="flex flex-col gap-3" data-testid="categories-panel">
        {error ? <Alert variant="danger">{message(error)}</Alert> : null}
        {confirming ? (
          <ConfirmDialog
            testId="category-confirm"
            returnFocusLabel={t('categories.menu', { name: categoryLabel(confirming.category) })}
            title={confirming.archived ? tc('categoryArchive.title') : tc('categoryRestore.title')}
            description={tc(confirming.archived ? 'categoryArchive.text' : 'categoryRestore.text', {
              name: categoryLabel(confirming.category),
            })}
            confirmLabel={
              confirming.archived ? tc('categoryArchive.yes') : tc('categoryRestore.yes')
            }
            pending={pending}
            onClose={() => setConfirming(null)}
            onConfirm={() => {
              setArchived(confirming.category.id, confirming.archived)
              setConfirming(null)
            }}
          />
        ) : null}
        {editing === 'new' ? (
          <NameForm kind={kind} category={null} onClose={() => setEditing(null)} />
        ) : null}
        <ul aria-label={t('categories.list')} className="flex flex-col gap-2">
          {categories
            .filter((c) => c.kind === kind)
            .map((category) =>
              editing === category.id ? (
                <li key={category.id}>
                  <NameForm kind={kind} category={category} onClose={() => setEditing(null)} />
                </li>
              ) : (
                <li
                  key={category.id}
                  className="flex min-h-14 items-center justify-between gap-2 rounded-lg border bg-card py-1.5 pr-1.5 pl-3"
                >
                  <span className="min-w-0 font-semibold break-words">
                    {categoryLabel(category)}
                  </span>
                  <span className="flex items-center gap-2">
                    {category.archived ? (
                      <Badge variant="neutral">{t('categories.archived')}</Badge>
                    ) : null}
                    <RowMenu
                      label={t('categories.menu', { name: categoryLabel(category) })}
                      testId="category-menu"
                      open={menu === category.id}
                      onOpenChange={(open) => setMenu(open ? category.id : null)}
                    >
                      <DropdownMenuItem onSelect={() => setEditing(category.id)}>
                        {t('categories.rename')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant={category.archived ? 'default' : 'destructive'}
                        disabled={pending}
                        onSelect={() =>
                          category.archived
                            ? setConfirming({ category, archived: false })
                            : setConfirming({ category, archived: true })
                        }
                      >
                        {category.archived ? t('categories.reactivate') : t('categories.archive')}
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
