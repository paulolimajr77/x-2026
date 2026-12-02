'use client'
import { useTranslations } from 'next-intl'
import { useId, useMemo, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { deleteService, saveService, setServiceStatus } from '@/lib/services/actions'
import { FIELD_STEP, parseServiceDraft, type ServiceDraft } from '@/lib/services/schema'
import { BasicsSection, SellSection, ValuesSection, type FieldContext } from './ServiceFields'

type Step = 1 | 2 | 3
const STEP_KEYS = ['basics', 'sell', 'values'] as const

type Props = {
  mode: 'create' | 'edit'
  initial: ServiceDraft
  /** Só na edição: situação atual e resumo do cabeçalho. */
  status?: 'active' | 'inactive'
  headerSummary?: string
  ctx: FieldContext
  onClose: () => void
}

/**
 * Janela do serviço: assistente de 3 passos ao criar, 3 abas ao editar (mesmos campos).
 * Fechar com algo mudado pergunta antes de descartar. Valida na tela com o mesmo esquema do
 * servidor; o servidor e o banco conferem de novo.
 */
export function ServiceDialog({ mode, initial, status, headerSummary, ctx, onClose }: Props) {
  const t = useTranslations('services')
  const formId = useId()
  const [draft, setDraft] = useState(initial)
  const [step, setStep] = useState<Step>(1)
  const [view, setView] = useState<'form' | 'discard' | 'delete'>('form')
  const [showErrors, setShowErrors] = useState(false)
  const [generalError, setGeneralError] = useState<string | null>(null)
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string>>({})
  const [menuOpen, setMenuOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const parsed = useMemo(
    () => parseServiceDraft(draft, ctx.locale, ctx.country),
    [draft, ctx.locale, ctx.country],
  )
  const clientErrors = parsed.ok ? {} : parsed.fieldErrors
  const visibleErrors = showErrors ? { ...serverFieldErrors, ...clientErrors } : {}

  const errorText = (key: string | undefined) =>
    key
      ? t.has(`errors.${key}` as never)
        ? t(`errors.${key}` as never)
        : t('errors.generic')
      : null
  const fieldError = (field: string) => errorText(visibleErrors[field])

  const patch = (changes: Partial<ServiceDraft>) => {
    setDraft((d) => ({ ...d, ...changes }))
    setGeneralError(null)
    setServerFieldErrors({})
  }

  const firstErrorStep = (errors: Record<string, string>, only?: Step): Step | null => {
    const steps = Object.keys(errors)
      .map((f) => FIELD_STEP[f] ?? 3)
      .filter((s) => only === undefined || s === only)
    return steps.length ? (Math.min(...steps) as Step) : null
  }

  const requestClose = () => {
    if (dirty) setView('discard')
    else onClose()
  }

  const submit = () => {
    if (!parsed.ok) {
      setShowErrors(true)
      const target = firstErrorStep(parsed.fieldErrors)
      if (target) setStep(target)
      return
    }
    setGeneralError(null)
    startTransition(async () => {
      const result = await saveService(draft)
      if (result.ok) {
        onClose()
        return
      }
      setShowErrors(true)
      setServerFieldErrors(result.fieldErrors)
      setGeneralError(result.error)
      const target = firstErrorStep(result.fieldErrors)
      if (target) setStep(target)
    })
  }

  const primary = () => {
    if (mode === 'edit' || step === 3) return submit()
    // Avançar: só trava pelos erros do passo atual.
    if (!parsed.ok && firstErrorStep(parsed.fieldErrors, step) !== null) {
      setShowErrors(true)
      return
    }
    setShowErrors(false)
    setStep((step + 1) as Step)
  }

  const changeStatus = (next: 'active' | 'inactive') => {
    setMenuOpen(false)
    startTransition(async () => {
      const result = await setServiceStatus(draft.id ?? '', next)
      if (result.ok) onClose()
      else setGeneralError(result.error)
    })
  }

  const remove = () =>
    startTransition(async () => {
      const result = await deleteService(draft.id ?? '')
      if (result.ok) onClose()
      else {
        setView('form')
        setGeneralError(result.error)
      }
    })

  const sections = { draft, patch, error: fieldError, ctx }

  // --- Confirmações (trocam o conteúdo da própria janela) ---
  if (view === 'discard' || view === 'delete') {
    const isDiscard = view === 'discard'
    return (
      <CenterDialog
        key={view}
        title={
          isDiscard
            ? mode === 'create'
              ? t('wizard.discardTitle')
              : t('edit.closeUnsavedTitle')
            : t('edit.deleteTitle')
        }
        onClose={() => setView('form')}
        testId={isDiscard ? 'discard-dialog' : 'delete-dialog'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setView('form')}
              className="rounded-md border px-4 py-2 text-sm"
            >
              {isDiscard ? t('wizard.keepEditing') : t('edit.cancel')}
            </button>
            <button
              type="button"
              onClick={isDiscard ? onClose : remove}
              disabled={pending}
              className="rounded-md bg-destructive px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              {isDiscard
                ? t('wizard.discard')
                : pending
                  ? t('edit.deleting')
                  : t('edit.deleteConfirm')}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink">
          {isDiscard
            ? mode === 'create'
              ? t('wizard.discardBody')
              : t('edit.closeUnsavedBody')
            : t('edit.deleteBody')}
        </p>
      </CenterDialog>
    )
  }

  // --- Cabeçalho ---
  const header =
    mode === 'edit' ? (
      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {status ? (
          <span
            className="rounded-full border px-2 py-0.5 text-xs"
            data-testid="service-status-badge"
          >
            {t(`status.${status}`)}
          </span>
        ) : null}
        {headerSummary ? <span>{headerSummary}</span> : null}
        <div className="relative ml-auto">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t('edit.menu')}
            onClick={() => setMenuOpen((o) => !o)}
            className="rounded-md border px-2 py-0.5"
          >
            <span aria-hidden="true">…</span>
          </button>
          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-10 mt-1 w-48 rounded-md border bg-card py-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => changeStatus(status === 'inactive' ? 'active' : 'inactive')}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-accent"
              >
                {status === 'inactive' ? t('edit.activate') : t('edit.inactivate')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  setView('delete')
                }}
                className="block w-full px-3 py-2 text-left text-sm text-destructive hover:bg-accent"
              >
                {t('edit.delete')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    ) : null

  const nav =
    mode === 'create' ? (
      <div className="mb-4">
        <div
          role="progressbar"
          aria-label={t('wizard.progress')}
          aria-valuemin={1}
          aria-valuemax={3}
          aria-valuenow={step}
          aria-valuetext={t('wizard.stepOf', { current: step, total: 3 })}
          className="h-1.5 w-full rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-brand" style={{ width: `${(step / 3) * 100}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {t('wizard.stepOf', { current: step, total: 3 })} ·{' '}
          {t(`wizard.steps.${STEP_KEYS[step - 1]}`)}
        </p>
      </div>
    ) : (
      <div role="tablist" aria-label={t('edit.tabsLabel')} className="mb-4 flex gap-1 border-b">
        {STEP_KEYS.map((key, i) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={step === i + 1}
            onClick={() => setStep((i + 1) as Step)}
            className="border-b-2 border-transparent px-3 py-2 text-sm aria-selected:border-brand aria-selected:font-medium"
          >
            {t(`edit.tabs.${key}`)}
          </button>
        ))}
      </div>
    )

  const footer =
    mode === 'create' ? (
      <>
        {step > 1 ? (
          <button
            type="button"
            onClick={() => setStep((step - 1) as Step)}
            className="rounded-md border px-4 py-2 text-sm"
          >
            {t('wizard.back')}
          </button>
        ) : (
          <button
            type="button"
            onClick={requestClose}
            className="rounded-md border px-4 py-2 text-sm"
          >
            {t('edit.cancel')}
          </button>
        )}
        <button
          type="submit"
          form={formId}
          disabled={pending}
          className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {step < 3 ? t('wizard.next') : pending ? t('wizard.creating') : t('wizard.create')}
        </button>
      </>
    ) : (
      <>
        <button
          type="button"
          onClick={requestClose}
          className="rounded-md border px-4 py-2 text-sm"
        >
          {t('edit.cancel')}
        </button>
        <button
          type="submit"
          form={formId}
          disabled={pending}
          className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {pending ? t('edit.saving') : t('edit.save')}
        </button>
      </>
    )

  return (
    <CenterDialog
      key="form"
      title={mode === 'create' ? t('wizard.title') : draft.name || t('edit.title')}
      onClose={requestClose}
      header={header}
      footer={footer}
      testId="service-dialog"
    >
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          primary()
        }}
      >
        {nav}
        <div role={mode === 'edit' ? 'tabpanel' : undefined}>
          {step === 1 ? <BasicsSection {...sections} /> : null}
          {step === 2 ? <SellSection {...sections} /> : null}
          {step === 3 ? <ValuesSection {...sections} /> : null}
        </div>
        {generalError ? (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {errorText(generalError)}
          </p>
        ) : null}
      </form>
    </CenterDialog>
  )
}
