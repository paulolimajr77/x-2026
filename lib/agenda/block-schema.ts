// Formulário de bloqueio de agenda (doc 12 §46): o que vem da tela, validado. Módulo puro. As
// mensagens de erro são CHAVES de messages/*.json › agenda.blocks.errors.*.
import { z } from 'zod'
import { isCivilDay } from '@/lib/finance/schema'
import type { BlockRepetition } from './blocks'

export const REASON_MAX = 120

export type BlockState = {
  ok: boolean
  error: string | null
  /** Campo da tela -> chave do erro. */
  fieldErrors: Record<string, string>
  /** Quantos bloqueios foram gravados na edição. */
  count?: number
}

export const INITIAL_BLOCK_STATE: BlockState = { ok: false, error: null, fieldErrors: {} }

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const day = z.string().refine(isCivilDay)
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

const common = { professional_id: uuid, reason: z.string().max(REASON_MAX) }
const periodSchema = z.object({
  ...common,
  start_date: day,
  start_time: time,
  end_date: day,
  end_time: time,
})
const repeatSchema = z.object({
  ...common,
  weekday: z.array(z.number().int().min(1).max(7)).min(1),
  from: time,
  to: time,
  from_date: day,
  until_date: day,
})

const FIELD_KEYS: Record<string, [field: string, key: string]> = {
  professional_id: ['professional', 'pickProfessional'],
  reason: ['reason', 'reasonTooLong'],
  start_date: ['start_date', 'invalidDate'],
  end_date: ['end_date', 'invalidDate'],
  from_date: ['from_date', 'invalidDate'],
  until_date: ['until_date', 'invalidDate'],
  start_time: ['start_time', 'invalidTime'],
  end_time: ['end_time', 'invalidTime'],
  from: ['from', 'invalidTime'],
  to: ['to', 'invalidTime'],
  weekday: ['weekdays', 'pickWeekday'],
}

type Common = { professionalId: string; reason: string | null }
export type PeriodInput = Common & {
  mode: 'period'
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}
export type RepeatInput = Common & { mode: 'repeat'; repetition: BlockRepetition }

export type BlockForm =
  | { ok: true; value: PeriodInput | RepeatInput }
  | { ok: false; fieldErrors: BlockState['fieldErrors'] }

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim()

function fieldErrorsOf(error: z.ZodError): BlockState['fieldErrors'] {
  const errors: BlockState['fieldErrors'] = {}
  for (const issue of error.issues) {
    const [field, key] = FIELD_KEYS[String(issue.path[0])] ?? ['form', 'review']
    errors[field] ??= key
  }
  return errors
}

export function readBlockForm(data: FormData): BlockForm {
  const base = { professional_id: text(data, 'professional_id'), reason: text(data, 'reason') }
  const who = (value: { professional_id: string; reason: string }): Common => ({
    professionalId: value.professional_id,
    reason: value.reason || null,
  })
  const bad = (field: string, key: string): BlockForm => ({
    ok: false,
    fieldErrors: { [field]: key },
  })

  if (text(data, 'mode') === 'repeat') {
    const parsed = repeatSchema.safeParse({
      ...base,
      weekday: data.getAll('weekday').map(Number),
      from: text(data, 'from'),
      to: text(data, 'to'),
      from_date: text(data, 'from_date'),
      until_date: text(data, 'until_date'),
    })
    if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) }
    const v = parsed.data
    if (v.to <= v.from) return bad('to', 'endBeforeStart')
    if (v.until_date < v.from_date) return bad('until_date', 'endBeforeStart')
    return {
      ok: true,
      value: {
        mode: 'repeat',
        ...who(v),
        repetition: {
          weekdays: v.weekday,
          from: v.from,
          to: v.to,
          startDate: v.from_date,
          endDate: v.until_date,
        },
      },
    }
  }

  const parsed = periodSchema.safeParse({
    ...base,
    start_date: text(data, 'start_date'),
    start_time: text(data, 'start_time'),
    end_date: text(data, 'end_date'),
    end_time: text(data, 'end_time'),
  })
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsOf(parsed.error) }
  const v = parsed.data
  if (`${v.end_date}T${v.end_time}` <= `${v.start_date}T${v.start_time}`) {
    return bad('end_time', 'endBeforeStart')
  }
  return {
    ok: true,
    value: {
      mode: 'period',
      ...who(v),
      startDate: v.start_date,
      startTime: v.start_time,
      endDate: v.end_date,
      endTime: v.end_time,
    },
  }
}
