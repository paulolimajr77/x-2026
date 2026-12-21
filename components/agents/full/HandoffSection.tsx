'use client'
// "Passar para uma pessoa" (B7Config2): palavras, avisos e o que fazer com o telemóvel da equipe.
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

export function HandoffSection({ values, setS, locked }: SectionProps) {
  const t = useTranslations('agents.full.handoff')
  const s = values.s
  return (
    <Section id="handoff" title={t('title')}>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="gap-4 p-5">
          <h3 className="text-lg font-bold text-ink">{t('when')}</h3>
          <Field>
            <FieldTitle
              htmlFor={fieldId('handoff_keywords')}
              label={t('keywords')}
              help={t('keywordsHelp')}
              soon={semEfeito('handoff_keywords')}
            />
            <Input
              id={fieldId('handoff_keywords')}
              value={s.handoff_keywords}
              disabled={locked || semEfeito('handoff_keywords')}
              onChange={(e) => setS({ handoff_keywords: e.target.value })}
            />
            <FieldDescription>{t('keywordsHint')}</FieldDescription>
          </Field>
          <SwitchRow
            id="handoff_sentiment_enabled"
            label={t('angry')}
            hint={t('angryHint')}
            help={t('angryHelp')}
            soon={semEfeito('handoff_sentiment_enabled')}
            checked={s.handoff_sentiment_enabled}
            disabled={locked}
            onChange={(on) => setS({ handoff_sentiment_enabled: on })}
          />
          <SwitchRow
            id="handoff_legal_enabled"
            label={t('legal')}
            hint={t('legalHint')}
            help={t('legalHelp')}
            soon={semEfeito('handoff_legal_enabled')}
            checked={s.handoff_legal_enabled}
            disabled={locked}
            onChange={(on) => setS({ handoff_legal_enabled: on })}
          />
          <SwitchRow
            id="handoff_always"
            label={t('always')}
            hint={t('alwaysHint')}
            help={t('alwaysHelp')}
            tag={<Tag>{t('alwaysTag')}</Tag>}
          />
          <Field>
            <FieldTitle
              htmlFor={fieldId('handoff_notice')}
              label={t('notice')}
              help={t('noticeHelp')}
              soon={semEfeito('handoff_notice')}
            />
            <Textarea
              id={fieldId('handoff_notice')}
              value={s.handoff_notice}
              rows={3}
              disabled={locked || semEfeito('handoff_notice')}
              onChange={(e) => setS({ handoff_notice: e.target.value })}
            />
            <FieldDescription>{t('noticeHint')}</FieldDescription>
          </Field>
        </Card>
        <Card className="gap-4 p-5">
          <h3 className="text-lg font-bold text-ink">{t('team')}</h3>
          <NumberField
            id="team_pause_minutes"
            label={t('pause')}
            hint={t('pauseHint')}
            help={t('pauseHelp')}
            soon={semEfeito('team_pause_minutes')}
            value={s.team_pause_minutes}
            disabled={locked}
            onChange={(v) => setS({ team_pause_minutes: v })}
          />
          <SwitchRow
            id="phone_commands_enabled"
            label={t('commands')}
            hint={t('commandsHint')}
            help={t('commandsHelp')}
            soon={semEfeito('phone_commands_enabled')}
            checked={s.phone_commands_enabled}
            disabled={locked}
            onChange={(on) => setS({ phone_commands_enabled: on })}
          />
          <SwitchRow
            id="auto_return_enabled"
            label={t('autoReturn')}
            hint={t('autoReturnHint')}
            help={t('autoReturnHelp')}
            soon={semEfeito('auto_return_enabled')}
            checked={s.auto_return_enabled}
            disabled={locked}
            onChange={(on) => setS({ auto_return_enabled: on })}
          />
          <SwitchRow
            id="resume_after_return"
            label={t('resume')}
            hint={t('resumeHint')}
            help={t('resumeHelp')}
            soon={semEfeito('resume_after_return')}
            checked={s.resume_after_return}
            disabled={locked}
            onChange={(on) => setS({ resume_after_return: on })}
          />
        </Card>
      </div>
      <Card className="max-w-3xl gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('ignore')}</h3>
        <Field>
          <FieldTitle
            htmlFor={fieldId('ignored_phone_phrases')}
            label={t('phrases')}
            help={t('phrasesHelp')}
            soon={semEfeito('ignored_phone_phrases')}
          />
          <Textarea
            id={fieldId('ignored_phone_phrases')}
            value={s.ignored_phone_phrases}
            rows={3}
            disabled={locked || semEfeito('ignored_phone_phrases')}
            onChange={(e) => setS({ ignored_phone_phrases: e.target.value })}
          />
          <FieldDescription>{t('phrasesHint')}</FieldDescription>
        </Field>
      </Card>
    </Section>
  )
}
