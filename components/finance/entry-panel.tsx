'use client'
// Nova receita, nova despesa e edição (doc 12 §29b e §48). A repetição só se escolhe na
// criação; editar muda só a ocorrência aberta. O painel de categorias fica FORA do <form>.
import { SlidersHorizontal } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { PatientPicker } from '@/components/patients/patient-picker'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { createEntry, updateEntry } from '@/lib/finance/actions'
import { FIXED_COUNTS, MAX_OCCURRENCES, RECURRENCE_INTERVALS } from '@/lib/finance/recurrence'
import type { RecurrenceInterval } from '@/lib/finance/recurrence'
import {
  DESCRIPTION_MAX,
  INITIAL_FINANCE_STATE,
  NOTES_MAX,
  RECURRENCE_KINDS,
  SUPPLIER_MAX,
  type EntryKind,
  type FinanceState,
  type RecurrenceKind,
} from '@/lib/finance/schema'
import type { EntryStatus } from '@/lib/finance/status'
import type { FinanceEntry } from '@/lib/finance/view'
import { centsToInput, parseMoneyInput } from '@/lib/money'
import type { PatientLabel } from '@/lib/patients/schema'
import { splitInstallments } from '@/lib/services/pricing'
import { CategoriesPanel } from './categories-panel'
import {
  methodChoices,
  money,
  useAuthorshipText,
  useFinanceText,
  type CategoryOption,
  type MethodOption,
  type Money,
} from './shared'

type ControlProps = {
  id: string
  name: string
  'aria-invalid'?: true
  'aria-describedby'?: string
}

/** Opções lado a lado; o valor escolhido vai num campo escondido do formulário. */
function Choice<T extends string>({
  name,
  label,
  value,
  options,
  onChange,
  hint,
}: {
  name: string
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  hint?: string
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel id={id}>{label}</FieldLabel>
      <input type="hidden" name={name} value={value} />
      <ToggleGroup
        type="single"
        spacing={0.5}
        value={value}
        // Tocar na opção já escolhida não a desmarca.
        onValueChange={(next) => (next ? onChange(next as T) : undefined)}
        aria-labelledby={id}
        className="max-w-full flex-wrap bg-muted p-[3px]"
      >
        {options.map((o) => (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            variant="segment"
            className="h-[34px] min-w-11 px-[13px] max-desk:h-11"
          >
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  )
}

/** Campos que moram na seção recolhível. */
const MORE_FIELDS = ['recurrence', 'interval', 'count', 'notes']

export function EntryPanel({
  kind,
  entry,
  categories,
  methods,
  today,
  money: format,
  canManageCategories,
  canPickPatient,
  forSale,
  onViewSale,
  onClose,
}: {
  kind: EntryKind
  /** Nulo = lançamento novo. */
  entry: FinanceEntry | null
  categories: CategoryOption[]
  methods: MethodOption[]
  today: string
  money: Money
  canManageCategories: boolean
  canPickPatient: boolean
  /** "Novo lançamento" do painel da venda (1.29): paciente e venda fixos, descrição sugerida. */
  forSale?: { saleId: string; patientId: string; patientName: string; description: string }
  /** Abre a venda de uma parcela (o valor dela só muda pelo ajuste da venda). */
  onViewSale?: (saleId: string) => void
  onClose: () => void
}) {
  const t = useTranslations('finance')
  const { categoryLabel, message } = useFinanceText()
  const authorshipOf = useAuthorshipText()
  const history = entry ? authorshipOf(entry) : null
  const clinic = useRenderedClinic()
  const formId = useId()
  const income = kind === 'income'

  const options = categories.filter(
    (c) => c.kind === kind && (!c.archived || c.id === entry?.categoryId),
  )
  const preferred = options.find((c) => c.defaultKey === (income ? 'sales' : 'operational'))
  const [categoryId, setCategoryId] = useState(entry?.categoryId ?? preferred?.id ?? '')
  const [patient, setPatient] = useState<PatientLabel | null>(
    entry?.patientId
      ? {
          id: entry.patientId,
          full_name: entry.patientName ?? '',
          preferred_name: null,
          phone_last4: null,
        }
      : null,
  )
  const [amount, setAmount] = useState(entry ? centsToInput(entry.amountCents) : '')
  const [status, setStatus] = useState<EntryStatus>(entry?.status ?? 'pending')
  const [recurrence, setRecurrence] = useState<RecurrenceKind>('single')
  const [interval, setEvery] = useState<RecurrenceInterval>('monthly')
  const [count, setCount] = useState('2')
  const [notes, setNotes] = useState(entry?.notes ?? '')
  const [managing, setManaging] = useState(false)
  const [section, setSection] = useState(entry?.notes ? 'more' : '')
  // Um por painel aberto: o banco não grava o mesmo pedido duas vezes.
  const [requestId] = useState(() => crypto.randomUUID())

  const [state, action, pending] = useActionState<FinanceState, FormData>(async (prev, form) => {
    const result = entry
      ? await updateEntry(clinic, entry.id, prev, form)
      : await createEntry(clinic, kind, prev, form)
    if (result.ok) onClose()
    // Erro num campo recolhido não pode ficar escondido.
    if (MORE_FIELDS.some((name) => result.fieldErrors[name])) setSection('more')
    return result
  }, INITIAL_FINANCE_STATE)

  const field = (
    name: string,
    label: string,
    control: (props: ControlProps) => React.ReactNode,
    hint?: React.ReactNode,
  ) => {
    const id = `${formId}-${name}`
    const error = state.fieldErrors[name]
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {control({
          id,
          name,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': error ? `${id}-error` : undefined,
        })}
        {hint ? <FieldDescription>{hint}</FieldDescription> : null}
        {error ? <FieldError id={`${id}-error`}>{message(error)}</FieldError> : null}
      </Field>
    )
  }

  const installments = recurrence === 'installments'
  const saleId = entry?.saleId ?? null
  const total = parseMoneyInput(amount, format.locale)
  const parts = Number(count)
  const preview =
    installments &&
    total !== null &&
    Number.isInteger(parts) &&
    parts >= 2 &&
    parts <= MAX_OCCURRENCES &&
    total >= parts
      ? splitInstallments(total, parts)
      : null
  const symbol = format.currency === 'EUR' ? '€' : 'R$'
  const title = entry
    ? t(income ? 'panel.editIncome' : 'panel.editExpense')
    : t(income ? 'panel.newIncome' : 'panel.newExpense')

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={title}
        subtitle={t('breadcrumb')}
        actionLabel={t(income ? 'panel.saveIncome' : 'panel.saveExpense')}
        actionFormId={formId}
        actionDisabled={pending}
      >
        <form
          id={formId}
          action={action}
          onSubmit={keepValues(action)}
          noValidate
          className="flex flex-col gap-4"
        >
          {state.error ? <Alert variant="danger">{message(state.error)}</Alert> : null}
          {entry ? (
            <input type="hidden" name="updated_at" value={entry.updatedAt} />
          ) : (
            <input type="hidden" name="client_request_id" value={requestId} />
          )}
          {entry && entry.recurrenceKind !== 'single' ? (
            <Alert>{t('panel.partOfRecurrence')}</Alert>
          ) : null}

          {forSale && !entry ? (
            <>
              <input type="hidden" name="patient_id" value={forSale.patientId} />
              <input type="hidden" name="sale_id" value={forSale.saleId} />
              <p className="text-sm" data-testid="entry-for-sale">
                {t('panel.forSale', { patient: forSale.patientName })}
              </p>
            </>
          ) : income ? (
            canPickPatient ? (
              <PatientPicker
                name="patient_id"
                label={t('panel.patient')}
                selected={patient}
                onSelect={setPatient}
              />
            ) : null
          ) : (
            field(
              'supplier_name',
              t('panel.supplier'),
              (props) => (
                <Input
                  {...props}
                  maxLength={SUPPLIER_MAX}
                  defaultValue={entry?.supplierName ?? ''}
                />
              ),
              t('panel.supplierHint'),
            )
          )}

          {field('description', t('panel.description'), (props) => (
            <Input
              {...props}
              maxLength={DESCRIPTION_MAX}
              defaultValue={entry?.description ?? forSale?.description ?? ''}
            />
          ))}

          {field(
            'amount',
            t(installments ? 'panel.total' : 'panel.amount', { currency: symbol }),
            (props) => (
              <Input
                {...props}
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                readOnly={saleId !== null}
                onChange={(e) => setAmount(e.target.value)}
              />
            ),
            saleId === null ? undefined : (
              <>
                {t('panel.saleLocked')}
                {onViewSale ? (
                  <Button type="button" variant="link" onClick={() => onViewSale(saleId)}>
                    {t('item.viewSale')}
                  </Button>
                ) : null}
              </>
            ),
          )}

          {field('due_date', t(installments ? 'panel.firstDue' : 'panel.due'), (props) => (
            <Input {...props} type="date" defaultValue={entry?.dueDate ?? today} />
          ))}

          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              {field('category_id', t('panel.category'), (props) => (
                <NativeSelect
                  {...props}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <NativeSelectOption value="">{t('panel.chooseCategory')}</NativeSelectOption>
                  {options.map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {categoryLabel(c)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ))}
            </div>
            {canManageCategories ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('panel.manageCategories')}
                title={t('panel.manageCategories')}
                onClick={() => setManaging(true)}
              >
                <SlidersHorizontal aria-hidden="true" />
              </Button>
            ) : null}
          </div>

          {field(
            'planned_method',
            t('panel.method'),
            (props) => (
              <NativeSelect {...props} defaultValue={entry?.plannedMethod ?? ''}>
                <NativeSelectOption value="">{t('panel.noMethod')}</NativeSelectOption>
                {methodChoices(methods, entry?.plannedMethod ?? null).map((m) => (
                  <NativeSelectOption key={m.key} value={m.key}>
                    {m.accepted ? m.label : t('panel.methodOff', { name: m.label })}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            ),
            t(income ? 'panel.methodHintIncome' : 'panel.methodHintExpense'),
          )}

          <Choice<EntryStatus>
            name="status"
            label={t('panel.status')}
            value={status}
            onChange={setStatus}
            options={[
              { value: 'pending', label: t('panel.pending') },
              { value: 'paid', label: t(income ? 'item.received' : 'item.paid') },
            ]}
            hint={status === 'paid' && recurrence !== 'single' ? t('panel.firstOnly') : undefined}
          />
          {status === 'paid'
            ? field('paid_day', t(income ? 'panel.receivedDay' : 'panel.paidDay'), (props) => (
                <Input {...props} type="date" max={today} defaultValue={entry?.paidDay ?? today} />
              ))
            : null}

          {/* Já estava pago: a forma usada pode ser corrigida aqui. */}
          {status === 'paid' && entry?.status === 'paid'
            ? field('paid_method', t('markPaid.method'), (props) => (
                <NativeSelect {...props} defaultValue={entry.paidMethod ?? ''}>
                  <NativeSelectOption value="">{t('panel.noMethod')}</NativeSelectOption>
                  {methodChoices(methods, entry.paidMethod).map((m) => (
                    <NativeSelectOption key={m.key} value={m.key}>
                      {m.accepted ? m.label : t('panel.methodOff', { name: m.label })}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ))
            : null}

          <Accordion type="single" collapsible value={section} onValueChange={setSection}>
            {/* Recolhido, o conteúdo some da tela mas continua montado no formulário. */}
            <AccordionItem
              value="more"
              className="data-[state=closed]:[&_[data-slot=accordion-content]]:hidden"
            >
              <AccordionTrigger>{t(entry ? 'panel.moreEdit' : 'panel.more')}</AccordionTrigger>
              <AccordionContent forceMount className="flex flex-col gap-4">
                {entry ? null : (
                  <>
                    <Choice<RecurrenceKind>
                      name="recurrence"
                      label={t('panel.recurrence')}
                      value={recurrence}
                      onChange={setRecurrence}
                      options={RECURRENCE_KINDS.map((key) => ({
                        value: key,
                        label: t(`panel.recurrences.${key}`),
                      }))}
                      hint={t('panel.recurrenceHint')}
                    />
                    {recurrence === 'fixed'
                      ? field(
                          'interval',
                          t('panel.interval'),
                          (props) => (
                            <NativeSelect
                              {...props}
                              value={interval}
                              onChange={(e) => setEvery(e.target.value as RecurrenceInterval)}
                            >
                              {RECURRENCE_INTERVALS.map((key) => (
                                <NativeSelectOption key={key} value={key}>
                                  {t(`panel.intervals.${key}`)}
                                </NativeSelectOption>
                              ))}
                            </NativeSelect>
                          ),
                          t('panel.fixedHint', { count: FIXED_COUNTS[interval] }),
                        )
                      : null}
                    {installments
                      ? field(
                          'count',
                          t('panel.count'),
                          (props) => (
                            <Input
                              {...props}
                              type="number"
                              min={2}
                              max={MAX_OCCURRENCES}
                              value={count}
                              onChange={(e) => setCount(e.target.value)}
                            />
                          ),
                          preview ? (
                            <span data-testid="installment-preview">
                              {t('panel.perInstallment', { amount: money(preview[0], format) })}
                              {preview[0] === preview[preview.length - 1]
                                ? null
                                : ` · ${t('panel.lastInstallment', {
                                    amount: money(preview[preview.length - 1], format),
                                  })}`}
                            </span>
                          ) : undefined,
                        )
                      : null}
                  </>
                )}
                {field(
                  'notes',
                  t('panel.notes'),
                  (props) => (
                    <Textarea
                      {...props}
                      maxLength={NOTES_MAX}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  ),
                  t('panel.counter', { count: notes.length, max: NOTES_MAX }),
                )}
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {history?.created ? (
            <section
              aria-label={t('authorship.history')}
              data-testid="entry-history"
              className="flex flex-col gap-1 border-t pt-3 text-xs text-muted-foreground"
            >
              <h3 className="font-bold uppercase">{t('authorship.history')}</h3>
              <p className="break-words">{history.created}</p>
              {history.paid ? <p className="break-words">{history.paid}</p> : null}
            </section>
          ) : null}
        </form>
      </SidePanel>
      {managing ? (
        <CategoriesPanel kind={kind} categories={categories} onClose={() => setManaging(false)} />
      ) : null}
    </>
  )
}
