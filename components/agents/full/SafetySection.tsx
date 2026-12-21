'use client'
// "Freios de segurança" (B7Config3): as travas fixas e os limites por atendimento e por conversa.
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { Field, FieldDescription } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { semEfeito } from '@/lib/ai/agents/leitores'
import {
  FieldTitle,
  fieldId,
  NumberField,
  Section,
  SwitchRow,
  Tag,
  type SectionProps,
} from './parts'

// As travas em si são da 2.13; aqui só se listam (desenho: todas "Sempre").
const LOCKS = [
  'noInsist',
  'introduce',
  'sendRhythm',
  'metaWindow',
  'streak',
  'noRepeat',
  'noPromise',
  'bookingProof',
  'noAgenda',
  'noClinical',
  'noInternal',
  'noHealth',
  'realSlots',
  'moneyByLevel',
] as const

export function SafetySection({ values, setS, locked }: SectionProps) {
  const t = useTranslations('agents.full.safety')
  const s = values.s
  return (
    <Section id="safety" title={t('title')}>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="gap-3 p-5">
          <div>
            <h3 className="text-lg font-bold text-ink">{t('locks')}</h3>
            <p className="text-sm text-muted-foreground">{t('locksHint')}</p>
          </div>
          {LOCKS.map((key) => (
            <SwitchRow
              key={key}
              id={`lock-${key}`}
              label={t(`lock.${key}.name` as 'lock.noInsist.name')}
              hint={
                t.has(`lock.${key}.hint` as 'lock.noInsist.hint')
                  ? t(`lock.${key}.hint` as 'lock.noInsist.hint')
                  : undefined
              }
              help={t('lockHelp')}
              tag={<Tag locked>{t('always')}</Tag>}
            />
          ))}
        </Card>
        <div className="flex flex-col gap-4">
          <Card className="gap-4 p-5">
            <h3 className="text-lg font-bold text-ink">{t('perCase')}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                id="max_actions"
                label={t('actions')}
                hint={t('actionsHint')}
                help={t('actionsHelp')}
                value={s.max_actions}
                disabled={locked}
                onChange={(v) => setS({ max_actions: v })}
              />
              <NumberField
                id="max_steps"
                label={t('steps')}
                hint={t('stepsHint')}
                help={t('stepsHelp')}
                value={s.max_steps}
                disabled={locked}
                onChange={(v) => setS({ max_steps: v })}
              />
              <NumberField
                id="max_reply_chars"
                label={t('volume')}
                hint={t('volumeHint')}
                help={t('volumeHelp')}
                value={s.max_reply_chars}
                disabled={locked}
                onChange={(v) => setS({ max_reply_chars: v })}
              />
              <Field>
                <FieldTitle
                  htmlFor={fieldId('cost_budget_micros')}
                  label={t('cost')}
                  help={t('costHelp')}
                />
                <Input
                  id={fieldId('cost_budget_micros')}
                  inputMode="decimal"
                  value={s.cost_usd}
                  disabled={locked}
                  onChange={(e) => setS({ cost_usd: e.target.value })}
                />
                <FieldDescription>{t('costHint')}</FieldDescription>
              </Field>
              <NumberField
                id="history_message_window"
                label={t('history')}
                hint={t('historyHint')}
                help={t('historyHelp')}
                value={s.history_message_window}
                disabled={locked}
                onChange={(v) => setS({ history_message_window: v })}
              />
              <NumberField
                id="history_token_window"
                label={t('tokens')}
                hint={t('tokensHint')}
                help={t('tokensHelp')}
                value={s.history_token_window}
                disabled={locked}
                onChange={(v) => setS({ history_token_window: v })}
              />
            </div>
          </Card>
          <Card className="gap-4 p-5">
            <h3 className="text-lg font-bold text-ink">{t('cap')}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                id="reply_cap_count"
                label={t('capCount')}
                hint={t('capCountHint')}
                help={t('capCountHelp')}
                value={s.reply_cap_count}
                disabled={locked}
                onChange={(v) => setS({ reply_cap_count: v })}
              />
              <NumberField
                id="reply_cap_minutes"
                label={t('capMinutes')}
                help={t('capMinutesHelp')}
                value={s.reply_cap_minutes}
                disabled={locked}
                onChange={(v) => setS({ reply_cap_minutes: v })}
              />
              <NumberField
                id="reply_cap_pause_minutes"
                label={t('capPause')}
                help={t('capPauseHelp')}
                soon={semEfeito('reply_cap_pause_minutes')}
                value={s.reply_cap_pause_minutes}
                disabled={locked}
                onChange={(v) => setS({ reply_cap_pause_minutes: v })}
              />
            </div>
          </Card>
          <Card className="gap-4 p-5">
            <h3 className="text-lg font-bold text-ink">{t('greeting')}</h3>
            <Field>
              <FieldTitle htmlFor={fieldId('greeting')} label={t('first')} help={t('firstHelp')} />
              <Textarea
                id={fieldId('greeting')}
                value={s.greeting}
                rows={3}
                disabled={locked}
                onChange={(e) => setS({ greeting: e.target.value })}
              />
            </Field>
          </Card>
        </div>
      </div>
    </Section>
  )
}
