// Formulário de receita e de despesa (doc 12 §48): validação e as linhas que vão para o banco.
// Módulo puro: serve à Server Action, à tela e aos testes. As mensagens de erro são CHAVES de
// messages/*.json › finance.errors.*.
import { z } from 'zod'
import { parseMoneyInput } from '@/lib/money'
import {
  MAX_OCCURRENCES,
  RECURRENCE_INTERVALS,
  addMonthsClamped,
  expandFixed,
  expandInstallments,
  type RecurrenceInterval,
} from './recurrence'
import { paidAtFor, todayIn, type EntryStatus } from './status'

export const ENTRY_KINDS = ['income', 'expense'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const RECURRENCE_KINDS = ['single', 'fixed', 'installments'] as const
export type RecurrenceKind = (typeof RECURRENCE_KINDS)[number]

export const DESCRIPTION_MAX = 120
export const SUPPLIER_MAX = 120
export const NOTES_MAX = 100
export const CATEGORY_NAME_MAX = 40

/** Categorias padrão (public.finance_categories.default_key). O nome vem do i18n. */
export const DEFAULT_CATEGORY_KEYS = {
  income: ['sales', 'loans', 'investments', 'refund'],
  expense: ['operational', 'rent', 'payroll', 'taxes', 'supplies', 'marketing'],
} as const
export type DefaultCategoryKey = (typeof DEFAULT_CATEGORY_KEYS)[EntryKind][number]

/** Resposta das ações do financeiro. */
export type FinanceState = {
  ok: boolean
  error: string | null
  fieldErrors: Record<string, string>
}
export const INITIAL_FINANCE_STATE: FinanceState = { ok: false, error: null, fieldErrors: {} }

export type EntryInput = {
  description: string
  amountCents: number
  dueDate: string
  categoryId: string
  plannedMethod: string | null
  status: EntryStatus
  /** Dia do recebimento ou pagamento, quando já está pago. */
  paidDay: string | null
  /** Forma usada, na edição de um lançamento pago. Ausente = a tela não mandou o campo. */
  paidMethod?: string | null
  /** Ausente = a tela não mandou o campo (não mexe no que está gravado). */
  patientId?: string | null
  /** Venda ligada (1.29: "Novo lançamento" do painel da venda); só receita, com paciente. */
  saleId?: string
  supplierName?: string | null
  notes: string | null
  recurrence:
    | { kind: 'single' }
    | { kind: 'fixed'; interval: RecurrenceInterval }
    | { kind: 'installments'; count: number }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Dia civil que existe, entre 1970 e 2199 (a repetição anual ainda cabe). */
export function isCivilDay(value: string): boolean {
  if (!/^(19[7-9]\d|2[01]\d\d)-\d{2}-\d{2}$/.test(value)) return false
  try {
    return addMonthsClamped(value, 0) === value
  } catch {
    return false
  }
}

const text = () => z.string().trim().default('')
const optional = (max: number) =>
  text()
    .pipe(z.string().max(max, 'tooLong'))
    .transform((v) => v || null)
const uuid = (message: string) => text().pipe(z.string().regex(UUID_RE, message))

const shape = z.object({
  description: text().pipe(z.string().min(1, 'required').max(DESCRIPTION_MAX, 'tooLong')),
  amount: text(),
  due_date: text().pipe(z.string().refine(isCivilDay, 'invalidDate')),
  category_id: uuid('invalidCategory'),
  planned_method: optional(40),
  status: z.enum(['pending', 'paid']).default('pending'),
  paid_day: text(),
  paid_method: z
    .string()
    .trim()
    .max(40, 'tooLong')
    .transform((v) => v || null)
    .optional(),
  patient_id: z
    .string()
    .trim()
    .refine((v) => v === '' || UUID_RE.test(v), 'invalidReference')
    .optional(),
  sale_id: z
    .string()
    .trim()
    .refine((v) => v === '' || UUID_RE.test(v), 'invalidReference')
    .optional(),
  // Sem default: campo que não veio fica ausente (diferente de vazio).
  supplier_name: z
    .string()
    .trim()
    .max(SUPPLIER_MAX, 'tooLong')
    .transform((v) => v || null)
    .optional(),
  notes: optional(NOTES_MAX),
  recurrence: z.enum(RECURRENCE_KINDS).default('single'),
  interval: text(),
  count: text(),
})

export function readEntryForm(
  fields: Record<string, string>,
  ctx: { kind: EntryKind; today: string },
): { ok: true; data: EntryInput } | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {}
  const parsed = shape.safeParse(fields)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message
  }

  // As regras entre campos são conferidas mesmo com outros erros, para a pessoa ver tudo junto.
  const get = (name: string) => (fields[name] ?? '').trim()
  const amountCents = parseMoneyInput(get('amount'), 'pt-BR')
  if (amountCents === null || amountCents <= 0) fieldErrors.amount ??= 'invalidAmount'

  const paid = get('status') === 'paid'
  const paidDay = get('paid_day')
  if (paid && !isCivilDay(paidDay)) fieldErrors.paid_day ??= 'invalidDate'
  else if (paid && paidDay > ctx.today) fieldErrors.paid_day ??= 'futureDate'

  const recurrence = get('recurrence') || 'single'
  const interval = RECURRENCE_INTERVALS.find((i) => i === get('interval'))
  if (recurrence === 'fixed' && !interval) fieldErrors.interval ??= 'invalidInterval'
  const count = /^\d{1,2}$/.test(get('count')) ? Number(get('count')) : 0
  if (
    recurrence === 'installments' &&
    (count < 2 || count > MAX_OCCURRENCES || (amountCents !== null && amountCents < count))
  ) {
    fieldErrors.count ??= 'invalidInstallments'
  }

  // Lançamento da venda é sempre do paciente dela (o banco confere que é o mesmo).
  if (ctx.kind === 'income' && get('sale_id') !== '' && get('patient_id') === '') {
    fieldErrors.patient_id ??= 'required'
  }

  if (!parsed.success || Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors }
  const v = parsed.data

  const data: EntryInput = {
    description: v.description,
    amountCents: amountCents!,
    dueDate: v.due_date,
    categoryId: v.category_id,
    plannedMethod: v.planned_method,
    status: v.status,
    paidDay: v.status === 'paid' ? v.paid_day : null,
    notes: v.notes,
    recurrence:
      v.recurrence === 'fixed'
        ? { kind: 'fixed', interval: interval! }
        : v.recurrence === 'installments'
          ? { kind: 'installments', count }
          : { kind: 'single' },
  }
  if (v.status === 'paid' && v.paid_method !== undefined) data.paidMethod = v.paid_method
  if (ctx.kind === 'income' && v.patient_id !== undefined) data.patientId = v.patient_id || null
  if (ctx.kind === 'income' && v.sale_id) data.saleId = v.sale_id
  if (ctx.kind === 'expense' && v.supplier_name !== undefined) data.supplierName = v.supplier_name
  return { ok: true, data }
}

/** As linhas de public.create_finance_entries. Com repetição, só a primeira nasce paga. */
export function newEntryRows(
  input: EntryInput,
  ctx: { kind: EntryKind; timeZone: string; now: Date; groupId: string },
) {
  const { recurrence } = input
  const first = { dueDate: input.dueDate, amountCents: input.amountCents }
  const occurrences =
    recurrence.kind === 'fixed'
      ? expandFixed(first, recurrence.interval)
      : recurrence.kind === 'installments'
        ? expandInstallments(input.amountCents, input.dueDate, recurrence.count)
        : [{ ...first, n: 1 }]

  return occurrences.map((o) => {
    const paid = o.n === 1 && input.status === 'paid' && input.paidDay !== null
    return {
      kind: ctx.kind,
      description: input.description,
      amount_cents: o.amountCents,
      due_date: o.dueDate,
      category_id: input.categoryId,
      planned_method: input.plannedMethod,
      status: paid ? 'paid' : 'pending',
      paid_at: paid ? paidAtFor(input.paidDay!, ctx.timeZone, ctx.now) : null,
      paid_method: paid ? input.plannedMethod : null,
      patient_id: input.patientId ?? null,
      sale_id: input.saleId ?? null,
      supplier_name: input.supplierName ?? null,
      installment_number: recurrence.kind === 'installments' ? o.n : null,
      installment_count: recurrence.kind === 'installments' ? recurrence.count : null,
      recurrence_group_id: recurrence.kind === 'single' ? null : ctx.groupId,
      recurrence_kind: recurrence.kind,
      recurrence_interval: recurrence.kind === 'fixed' ? recurrence.interval : null,
      notes: input.notes,
    }
  })
}

/**
 * O que a edição grava: muda só esta ocorrência, nunca a repetição. Quem continua pago no mesmo
 * dia mantém o instante gravado. A forma usada só muda se a tela a mandar; a prevista não a troca.
 */
export function entryChanges(
  input: EntryInput,
  current: { status: EntryStatus; paid_at: string | null; paid_method: string | null },
  ctx: { timeZone: string; now: Date },
) {
  const wasPaid = current.status === 'paid' && current.paid_at !== null
  let paid_at: string | null = null
  let paid_method: string | null = null
  if (input.status === 'paid' && input.paidDay !== null) {
    const sameDay = wasPaid && todayIn(ctx.timeZone, new Date(current.paid_at!)) === input.paidDay
    paid_at = sameDay ? current.paid_at : paidAtFor(input.paidDay, ctx.timeZone, ctx.now)
    paid_method =
      input.paidMethod !== undefined
        ? input.paidMethod
        : wasPaid
          ? current.paid_method
          : input.plannedMethod
  }
  return {
    description: input.description,
    amount_cents: input.amountCents,
    due_date: input.dueDate,
    category_id: input.categoryId,
    planned_method: input.plannedMethod,
    status: input.status,
    paid_at,
    paid_method,
    notes: input.notes,
    ...(input.patientId === undefined ? {} : { patient_id: input.patientId }),
    ...(input.supplierName === undefined ? {} : { supplier_name: input.supplierName }),
  }
}
