'use client'
// "Estilo de resposta" e "De onde tira as respostas" (B7Config3).
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { semEfeito } from '@/lib/ai/agents/leitores'
import {
  fieldId,
  Help,
  NumberField,
  Section,
  Segmented,
  SoonTag,
  SwitchRow,
  type SectionProps,
} from './parts'

export function StyleSection({ values, setS, locked }: SectionProps) {
  const t = useTranslations('agents.full.style')
  const s = values.s
  return (
    <Section id="style" title={t('title')}>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="gap-4 p-5">
          <h3 className="text-lg font-bold text-ink">{t('writes')}</h3>
          <NumberField
            id="inbound_debounce_ms"
            label={t('wait')}
            hint={t('waitHint')}
            help={t('waitHelp')}
            value={s.inbound_debounce_s}
            disabled={locked}
            onChange={(v) => setS({ inbound_debounce_s: v })}
          />
          <SwitchRow
            id="typing_indicator"
            label={t('typing')}
            help={t('typingHelp')}
            checked={s.typing_indicator}
            disabled={locked}
            onChange={(on) => setS({ typing_indicator: on })}
          />
          <SwitchRow
            id="split_messages"
            label={t('split')}
            hint={t('splitHint')}
            help={t('splitHelp')}
            checked={s.split_messages}
            disabled={locked}
            onChange={(on) => setS({ split_messages: on })}
          />
          <NumberField
            id="split_max_messages"
            label={t('splitMax')}
            hint={t('splitMaxHint')}
            help={t('splitMaxHelp')}
            value={s.split_max_messages}
            disabled={locked}
            onChange={(v) => setS({ split_max_messages: v })}
          />
        </Card>
        <Card className="gap-4 p-5">
          <h3 className="text-lg font-bold text-ink">{t('rhythm')}</h3>
          <NumberField
            id="reply_min_interval_ms"
            label={t('interval')}
            help={t('intervalHelp')}
            value={s.reply_min_interval_s}
            disabled={locked}
            onChange={(v) => setS({ reply_min_interval_s: v })}
          />
          <NumberField
            id="reply_rest_ms"
            label={t('rest')}
            hint={t('restHint')}
            help={t('restHelp')}
            value={s.reply_rest_s}
            disabled={locked}
            onChange={(v) => setS({ reply_rest_s: v })}
          />
          <SwitchRow
            id="image_vision_enabled"
            label={t('images')}
            hint={t('imagesHint')}
            help={t('imagesHelp')}
            soon={semEfeito('image_vision_enabled')}
            checked={s.image_vision_enabled}
            disabled={locked}
            onChange={(on) => setS({ image_vision_enabled: on })}
          />
          <SwitchRow
            id="audio_transcription_enabled"
            label={t('audio')}
            hint={t('audioHint')}
            help={t('audioHelp')}
            soon={semEfeito('audio_transcription_enabled')}
            checked={s.audio_transcription_enabled}
            disabled={locked}
            onChange={(on) => setS({ audio_transcription_enabled: on })}
          />
        </Card>
      </div>
    </Section>
  )
}

export function MaterialsSection({
  values,
  set,
  locked,
  sources,
  ready,
}: SectionProps & { sources: { id: string; name: string }[]; ready: number }) {
  const t = useTranslations('agents.full.materials')
  const known = new Set(sources.map((m) => m.id))
  const toggle = (id: string, on: boolean) =>
    set({
      knowledgeSourceIds: on
        ? [...values.knowledgeSourceIds, id]
        : values.knowledgeSourceIds.filter((x) => x !== id),
    })
  return (
    <Section id="materials" title={t('title')}>
      <Card className="gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('card')}</h3>
        <SwitchRow
          id="useKnowledge"
          label={t('use')}
          help={t('useHelp')}
          soon={semEfeito('knowledge_scope')}
          hint={
            <>
              {t('ready', { count: ready })}{' '}
              <Link href="/ia/conhecimento" className="underline">
                {t('link')}
              </Link>
            </>
          }
          checked={values.useKnowledge}
          disabled={locked}
          onChange={(useKnowledge) => set({ useKnowledge })}
        />
        {values.useKnowledge ? (
          <SwitchRow
            id="knowledgeRequired"
            label={t('required')}
            help={t('requiredHelp')}
            soon={semEfeito('knowledge_required')}
            checked={values.knowledgeRequired}
            disabled={locked}
            onChange={(knowledgeRequired) => set({ knowledgeRequired })}
          />
        ) : null}
        {values.useKnowledge ? (
          <Segmented
            id="knowledgeChoice"
            label={t('which')}
            help={t('whichHelp')}
            soon={semEfeito('knowledge_scope')}
            value={values.knowledgeChoice}
            disabled={locked}
            options={[
              { value: 'all', label: t('all') },
              { value: 'selected', label: t('selected') },
            ]}
            onChange={(knowledgeChoice) => set({ knowledgeChoice })}
          />
        ) : null}
        {values.useKnowledge && values.knowledgeChoice === 'selected' ? (
          <FieldSet id={fieldId('knowledgeSourceIds')}>
            <FieldLegend variant="label">
              {t('pick')}
              <Help
                label={t('pick')}
                text={t('pickHelp')}
                soon={semEfeito('knowledge_source_ids')}
              />
              {semEfeito('knowledge_source_ids') ? <SoonTag /> : null}
            </FieldLegend>
            {sources.length === 0 ? <FieldDescription>{t('none')}</FieldDescription> : null}
            {sources.map((m) => (
              <Field key={m.id} orientation="horizontal">
                <Checkbox
                  id={`${fieldId('source')}-${m.id}`}
                  checked={values.knowledgeSourceIds.includes(m.id)}
                  disabled={locked || semEfeito('knowledge_source_ids')}
                  onCheckedChange={(on) => toggle(m.id, on === true)}
                />
                <FieldLabel htmlFor={`${fieldId('source')}-${m.id}`} className="font-normal">
                  {m.name}
                </FieldLabel>
              </Field>
            ))}
            {values.knowledgeSourceIds
              .filter((id) => !known.has(id))
              .map((id) => (
                <Field key={id} orientation="horizontal">
                  <Checkbox
                    id={`${fieldId('source')}-${id}`}
                    checked
                    disabled={locked || semEfeito('knowledge_source_ids')}
                    onCheckedChange={() => toggle(id, false)}
                  />
                  <FieldLabel htmlFor={`${fieldId('source')}-${id}`} className="font-normal">
                    {t('removed')}
                  </FieldLabel>
                </Field>
              ))}
          </FieldSet>
        ) : null}
      </Card>
    </Section>
  )
}
