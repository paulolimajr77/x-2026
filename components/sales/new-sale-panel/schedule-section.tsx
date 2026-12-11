'use client'
// "Agendar agora" (doc 12 §4c): horários fixos da semana (dia, hora, profissional e sala), a lista
// de atendimentos que sai deles (cada um editável) e os avisos de cada horário. Os avisos não
// impedem a venda.
import { Plus, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { SlotIssue } from '@/lib/agenda/slots'
import { formatCivilDate } from '@/lib/dates'
import { MAX_SCHEDULE_RULES, type RuleDraft, type SlotDraft } from '@/lib/sales/draft'
import type { SalePerson } from '@/lib/sales/read'
import { Choice } from './shared'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
/** A lista resumida mostra só as primeiras; "Ver todas" abre o resto (1.42). */
const SLOTS_SHOWN = 20

/** Dia civil 'AAAA-MM-DD' como data curta no idioma da clínica. */
export const shortDate = (day: string, locale: string) => formatCivilDate(day, locale, 'short')

/** "Quando agendar": depois, ou agora com os horários da semana. */
export function WhenSection({
  when,
  onWhen,
  ...schedule
}: {
  when: 'later' | 'now'
  onWhen: (when: 'later' | 'now') => void
} & Parameters<typeof ScheduleSection>[0]) {
  const t = useTranslations('sales.panel')
  return (
    <div className="flex flex-col gap-3">
      <Choice<'later' | 'now'>
        label={t('when')}
        value={when}
        onChange={onWhen}
        options={[
          { value: 'later', label: t('later') },
          { value: 'now', label: t('now') },
        ]}
      />
      {when === 'now' ? <ScheduleSection {...schedule} /> : null}
    </div>
  )
}

export function ScheduleSection({
  rules,
  onRules,
  slots,
  onSlot,
  issues,
  missingHour,
  expected,
  closedSkipped,
  ruleLimit,
  professionals,
  rooms,
}: {
  rules: RuleDraft[]
  onRules: (rules: RuleDraft[]) => void
  slots: SlotDraft[]
  onSlot: (index: number, change: Partial<SlotDraft>) => void
  /** Avisos de cada atendimento da lista (na mesma ordem), quando já conferidos. */
  issues: SlotIssue[][] | null
  /** Linhas cuja hora não existe nesse dia (mudança de hora), na mesma ordem da lista. */
  missingHour: boolean[]
  /** Quantos atendimentos a venda tem (a lista pode ter menos, num plano). */
  expected: number
  /** Sessões do plano que caem em feriado ou dia fechado e ficam para marcar depois (1.42). */
  closedSkipped: number
  /** Plano: quantos horários fixos o serviço aceita (vezes por semana); nulo = sem limite. */
  ruleLimit: number | null
  professionals: SalePerson[]
  rooms: SalePerson[]
}) {
  const t = useTranslations('sales.panel')
  const setRule = (index: number, change: Partial<RuleDraft>) =>
    onRules(rules.map((r, i) => (i === index ? { ...r, ...change } : r)))
  const anyIssue = issues?.some((list) => list.length > 0) ?? false
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? slots : slots.slice(0, SLOTS_SHOWN)
  const full = ruleLimit !== null && rules.length >= ruleLimit

  if (professionals.length === 0) return <Alert variant="warn">{t('noProfessionals')}</Alert>

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-3.5" data-testid="schedule">
      <p className="text-xs text-muted-foreground">{t('scheduleHint')}</p>
      {rules.map((rule, index) => (
        <fieldset
          key={index}
          className="grid min-w-0 grid-cols-2 gap-3 max-tab:grid-cols-1"
          data-testid="sale-rule"
        >
          <legend className="mb-2 flex w-full items-center justify-between text-sm font-bold text-ink">
            {t('rule', { n: index + 1 })}
            {rules.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('removeRule', { n: index + 1 })}
                onClick={() => onRules(rules.filter((_, i) => i !== index))}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            ) : null}
          </legend>
          <SelectField
            label={t('weekday')}
            value={String(rule.weekday)}
            onChange={(v) => setRule(index, { weekday: Number(v) })}
          >
            {WEEKDAYS.map((d) => (
              <NativeSelectOption key={d} value={String(d)}>
                {t(`weekdays.${d}`)}
              </NativeSelectOption>
            ))}
          </SelectField>
          <Field>
            <FieldLabel>{t('time')}</FieldLabel>
            <Input
              type="time"
              aria-label={t('time')}
              value={rule.time}
              onChange={(e) => setRule(index, { time: e.target.value })}
            />
          </Field>
          <SelectField
            label={t('professional')}
            value={rule.professionalId}
            onChange={(v) => setRule(index, { professionalId: v })}
          >
            <NativeSelectOption value="">{t('chooseProfessional')}</NativeSelectOption>
            {professionals.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
              </NativeSelectOption>
            ))}
          </SelectField>
          {rooms.length > 0 ? (
            <SelectField
              label={t('room')}
              value={rule.roomId}
              onChange={(v) => setRule(index, { roomId: v })}
            >
              <NativeSelectOption value="">{t('noRoom')}</NativeSelectOption>
              {rooms.map((r) => (
                <NativeSelectOption key={r.id} value={r.id}>
                  {r.name}
                </NativeSelectOption>
              ))}
            </SelectField>
          ) : null}
        </fieldset>
      ))}
      {full ? (
        <p className="text-xs text-muted-foreground">{t('ruleLimit', { count: ruleLimit })}</p>
      ) : null}
      {rules.length < MAX_SCHEDULE_RULES && !full ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() =>
            onRules([
              ...rules,
              {
                weekday: 1,
                time: rules[rules.length - 1]?.time ?? '09:00',
                professionalId: rules[rules.length - 1]?.professionalId ?? '',
                roomId: rules[rules.length - 1]?.roomId ?? '',
              },
            ])
          }
        >
          <Plus aria-hidden="true" />
          {t('addRule')}
        </Button>
      ) : null}

      {slots.length > 0 ? (
        <section aria-label={t('slotsTitle')} className="flex flex-col gap-3 border-t pt-3">
          <h3 className="text-sm font-bold text-ink">{t('slotsTitle')}</h3>
          {closedSkipped > 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="slots-closed">
              {t('slotsClosed', { total: expected, marked: slots.length, skipped: closedSkipped })}
            </p>
          ) : slots.length < expected ? (
            <p className="text-xs text-muted-foreground">
              {t('slotsPartial', { count: slots.length, total: expected })}
            </p>
          ) : null}
          <ol className="flex flex-col gap-3">
            {shown.map((slot, index) => (
              <li
                key={index}
                data-testid="sale-slot"
                className="flex flex-col gap-1.5 rounded-lg border p-2.5"
              >
                <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                  <Input
                    type="date"
                    aria-label={t('slotDayLabel', { n: index + 1 })}
                    value={slot.day}
                    onChange={(e) => onSlot(index, { day: e.target.value })}
                  />
                  <Input
                    type="time"
                    aria-label={t('slotTimeLabel', { n: index + 1 })}
                    value={slot.time}
                    onChange={(e) => onSlot(index, { time: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 max-tab:grid-cols-1">
                  <NativeSelect
                    aria-label={t('slotProfessionalLabel', { n: index + 1 })}
                    value={slot.professionalId}
                    onChange={(e) => onSlot(index, { professionalId: e.target.value })}
                  >
                    <NativeSelectOption value="">{t('chooseProfessional')}</NativeSelectOption>
                    {professionals.map((p) => (
                      <NativeSelectOption key={p.id} value={p.id}>
                        {p.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  {rooms.length > 0 ? (
                    <NativeSelect
                      aria-label={t('slotRoomLabel', { n: index + 1 })}
                      value={slot.roomId}
                      onChange={(e) => onSlot(index, { roomId: e.target.value })}
                    >
                      <NativeSelectOption value="">{t('noRoom')}</NativeSelectOption>
                      {rooms.map((r) => (
                        <NativeSelectOption key={r.id} value={r.id}>
                          {r.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ) : null}
                </div>
                {missingHour[index] ? (
                  <p role="status" className="text-xs font-semibold text-warn">
                    {t('slotMissingHour')}
                  </p>
                ) : null}
                {(issues?.[index] ?? []).map((issue) => (
                  <p key={issue} role="status" className="text-xs font-semibold text-warn">
                    {t(`issues.${issue}`, {
                      name: professionals.find((p) => p.id === slot.professionalId)?.name ?? '',
                    })}
                  </p>
                ))}
              </li>
            ))}
          </ol>
          {slots.length > shown.length ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => setShowAll(true)}
            >
              {t('slotsShowAll', { count: slots.length })}
            </Button>
          ) : null}
          {anyIssue ? <p className="text-xs text-muted-foreground">{t('issuesNote')}</p> : null}
        </section>
      ) : null}
    </div>
  )
}

function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: React.ReactNode
}) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <NativeSelect aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </NativeSelect>
    </Field>
  )
}
