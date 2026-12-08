'use client'
import { useTranslations } from 'next-intl'
import { useId, useMemo, useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { MoreMenu } from '@/components/layout/MoreMenu'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { deleteService, saveService, setServiceStatus } from '@/lib/services/actions'
import { FIELD_STEP, parseServiceDraft, type ServiceDraft } from '@/lib/services/schema'
import { ProfessionalsStep } from './ProfessionalsStep'
import { BasicsSection, SellSection, ValuesSection, type FieldContext } from './ServiceFields'

type Step = 1 | 2 | 3 | 4
const STEP_KEYS = ['basics', 'sell', 'values', 'professionals'] as const
const LAST: Step = 4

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
  const tc = useTranslations('confirmations')
  const clinic = useRenderedClinic()
  const formId = useId()
  const [draft, setDraft] = useState(initial)
  const [step, setStep] = useState<Step>(1)
  const [view, setView] = useState<'form' | 'discard' | 'delete'>('form')
  const [confirmInactivate, setConfirmInactivate] = useState(false)
  const [confirmActivate, setConfirmActivate] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [generalError, setGeneralError] = useState<string | null>(null)
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string>>({})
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
      const result = await saveService(clinic, draft)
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
    if (mode === 'edit' || step === LAST) return submit()
    // Avançar: só trava pelos erros do passo atual.
    if (!parsed.ok && firstErrorStep(parsed.fieldErrors, step) !== null) {
      setShowErrors(true)
      return
    }
    setShowErrors(false)
    setStep((step + 1) as Step)
  }

  const changeStatus = (next: 'active' | 'inactive') => {
    startTransition(async () => {
      const result = await setServiceStatus(clinic, draft.id ?? '', next)
      if (result.ok) onClose()
      else {
        setConfirmInactivate(false)
        setConfirmActivate(false)
        setGeneralError(result.error)
      }
    })
  }

  const remove = () =>
    startTransition(async () => {
      const result = await deleteService(clinic, draft.id ?? '')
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
            <Button type="button" variant="outline" onClick={() => setView('form')}>
              {isDiscard ? t('wizard.keepEditing') : t('edit.cancel')}
            </Button>
            <Button
              type="button"
              onClick={isDiscard ? onClose : remove}
              disabled={pending}
              variant="destructive"
            >
              {isDiscard
                ? t('wizard.discard')
                : pending
                  ? t('edit.deleting')
                  : t('edit.deleteConfirm')}
            </Button>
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
          <Badge
            variant={status === 'active' ? 'ok' : 'neutral'}
            data-testid="service-status-badge"
          >
            {t(`status.${status}`)}
          </Badge>
        ) : null}
        {headerSummary ? <span className="min-w-0 break-words">{headerSummary}</span> : null}
        <div className="ml-auto">
          <MoreMenu
            items={[
              status === 'inactive'
                ? {
                    key: 'activate',
                    label: t('edit.activate'),
                    description: t('edit.activateHint'),
                    onSelect: () => setConfirmActivate(true),
                  }
                : {
                    key: 'inactivate',
                    label: t('edit.inactivate'),
                    description: t('edit.inactivateHint'),
                    onSelect: () => setConfirmInactivate(true),
                  },
              {
                key: 'delete',
                label: t('edit.delete'),
                description: t('edit.deleteHint'),
                onSelect: () => setView('delete'),
              },
            ]}
          />
        </div>
      </div>
    ) : (
      <p className="mt-1 text-xs text-muted-foreground">
        {t('wizard.stepOf', { current: step, total: LAST })}
      </p>
    )

  const progress = (
    <div
      role="progressbar"
      aria-label={t('wizard.progress')}
      aria-valuemin={1}
      aria-valuemax={LAST}
      aria-valuenow={step}
      aria-valuetext={t('wizard.stepOf', { current: step, total: LAST })}
      className="mb-4 grid grid-cols-4 gap-2 max-tab:grid-cols-2"
    >
      {STEP_KEYS.map((key, i) => (
        <div key={key} className="min-w-0">
          <div className={`h-[5px] rounded-full ${i < step ? 'bg-brand' : 'bg-muted'}`} />
          <p className="mt-1.5 text-xs font-bold break-words">
            {i + 1} · {t(`wizard.steps.${key}`)}
          </p>
        </div>
      ))}
    </div>
  )

  // Serviço de pacote sem pack ativo não avança nem guarda (1.33); o aviso fica no bloco "Packs".
  const needsPack = step === 3 && clientErrors.packs === 'package_needs_pack'

  const submitLabel =
    mode === 'edit'
      ? pending
        ? t('edit.saving')
        : t('edit.save')
      : step < LAST
        ? t('wizard.next')
        : pending
          ? t('wizard.creating')
          : t('wizard.create')

  const footer = (
    <>
      <Button type="button" variant="outline" onClick={requestClose}>
        {t('edit.cancel')}
      </Button>
      {mode === 'create' && step > 1 ? (
        <Button type="button" variant="outline" onClick={() => setStep((step - 1) as Step)}>
          {t('wizard.back')}
        </Button>
      ) : null}
      <Button type="submit" form={formId} disabled={pending || needsPack}>
        {submitLabel}
      </Button>
    </>
  )

  const section = (
    <>
      {step === 1 ? <BasicsSection {...sections} /> : null}
      {step === 2 ? <SellSection {...sections} /> : null}
      {step === 3 ? <ValuesSection {...sections} /> : null}
      {step === 4 ? (
        <ProfessionalsStep
          draft={draft}
          patch={patch}
          error={fieldError('professionals')}
          professionals={ctx.professionals}
          currency={ctx.currency}
          locale={ctx.locale}
        />
      ) : null}
    </>
  )

  return (
    <>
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
          {mode === 'create' ? (
            <>
              {progress}
              {section}
            </>
          ) : (
            <Tabs value={String(step)} onValueChange={(v) => setStep(Number(v) as Step)}>
              <TabsList aria-label={t('edit.tabsLabel')} className="mb-1">
                {STEP_KEYS.map((key, i) => (
                  <TabsTrigger key={key} value={String(i + 1)}>
                    {t(`edit.tabs.${key}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
              <TabsContent value={String(step)}>{section}</TabsContent>
            </Tabs>
          )}
          {generalError ? (
            <Alert variant="danger" className="mt-4">
              {errorText(generalError)}
            </Alert>
          ) : null}
        </form>
      </CenterDialog>
      {confirmActivate ? (
        <ConfirmDialog
          testId="activate-confirm"
          title={tc('serviceRestore.title')}
          description={tc('serviceRestore.text', { name: draft.name })}
          confirmLabel={tc('serviceRestore.yes')}
          pending={pending}
          onClose={() => setConfirmActivate(false)}
          onConfirm={() => changeStatus('active')}
        />
      ) : null}
      {confirmInactivate ? (
        <ConfirmDialog
          testId="inactivate-confirm"
          title={tc('serviceInactivate.title')}
          description={tc('serviceInactivate.text', { name: draft.name })}
          confirmLabel={tc('serviceInactivate.yes')}
          pending={pending}
          onClose={() => setConfirmInactivate(false)}
          onConfirm={() => changeStatus('inactive')}
        />
      ) : null}
    </>
  )
}
