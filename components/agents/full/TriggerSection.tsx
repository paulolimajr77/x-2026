'use client'
// "Quando ele entra em ação" (B7Config1): público, prioridade, por origem e horário.
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import type { OriginChannel } from '@/lib/ai/agents/read'
import { fieldId, NumberField, Section, Segmented, SwitchRow, type SectionProps } from './parts'

export function TriggerSection({
  values,
  set,
  locked,
  origins,
}: SectionProps & { origins: OriginChannel[] }) {
  const t = useTranslations('agents.full.trigger')
  const tp = useTranslations('patients')
  const label = (o: OriginChannel) =>
    o.defaultKey ? tp(`channels.keys.${o.defaultKey}` as 'channels.keys.whatsapp') : o.name
  const known = new Set(origins.map((o) => o.id))
  const toggleOrigin = (id: string, on: boolean) =>
    set({ originIds: on ? [...values.originIds, id] : values.originIds.filter((x) => x !== id) })
  return (
    <Section id="trigger" title={t('title')}>
      <Card className="gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('who')}</h3>
        <Segmented
          id="audience"
          label={t('audience')}
          value={values.audience}
          disabled={locked}
          options={[
            { value: 'all', label: t('audienceAll') },
            { value: 'patients', label: t('audiencePatients') },
            { value: 'unknown', label: t('audienceUnknown') },
          ]}
          onChange={(audience) => set({ audience })}
        />
        <NumberField
          id="priority"
          label={t('priority')}
          hint={t('priorityHint')}
          value={values.priority}
          disabled={locked}
          onChange={(priority) => set({ priority })}
        />
      </Card>
      <Card className="gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('byOrigin')}</h3>
        <Segmented
          id="originRule"
          label={t('rule')}
          value={values.originRule}
          disabled={locked}
          options={[
            { value: 'all', label: t('ruleAll') },
            { value: 'only', label: t('ruleOnly') },
            { value: 'except', label: t('ruleExcept') },
          ]}
          // Atender só e Não atender nunca guardam as duas listas ao mesmo tempo.
          onChange={(originRule) =>
            set({ originRule, originIds: originRule === 'all' ? [] : values.originIds })
          }
        />
        {values.originRule === 'all' ? null : (
          <FieldSet id={fieldId('origin_channel_ids')}>
            <FieldLegend variant="label">{t('origins')}</FieldLegend>
            {origins.map((o) => (
              <Field key={o.id} orientation="horizontal">
                <Checkbox
                  id={`${fieldId('origin')}-${o.id}`}
                  checked={values.originIds.includes(o.id)}
                  disabled={locked}
                  onCheckedChange={(on) => toggleOrigin(o.id, on === true)}
                />
                <FieldLabel htmlFor={`${fieldId('origin')}-${o.id}`} className="font-normal">
                  {label(o)}
                </FieldLabel>
              </Field>
            ))}
            {values.originIds
              .filter((id) => !known.has(id))
              .map((id) => (
                <Field key={id} orientation="horizontal">
                  <Checkbox
                    id={`${fieldId('origin')}-${id}`}
                    checked
                    disabled={locked}
                    onCheckedChange={() => toggleOrigin(id, false)}
                  />
                  <FieldLabel htmlFor={`${fieldId('origin')}-${id}`} className="font-normal">
                    {t('removed')}
                  </FieldLabel>
                </Field>
              ))}
            <FieldDescription>{t('originsHint')}</FieldDescription>
          </FieldSet>
        )}
      </Card>
      <Card className="gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('when')}</h3>
        <SwitchRow
          id="business_hours_only"
          label={t('hoursOnly')}
          hint={t('hoursOnlyHint')}
          checked={values.businessHoursOnly}
          disabled={locked}
          onChange={(businessHoursOnly) => set({ businessHoursOnly })}
        />
        {values.businessHoursOnly ? (
          <>
            <SwitchRow
              id="use_holidays"
              label={t('holidays')}
              hint={t('holidaysHint')}
              checked={values.useHolidays}
              disabled={locked}
              onChange={(useHolidays) => set({ useHolidays })}
            />
            <Segmented
              id="after_hours"
              label={t('afterHours')}
              value={values.afterHours}
              disabled={locked}
              options={[
                { value: 'notice', label: t('afterNotice') },
                { value: 'silent', label: t('afterSilent') },
              ]}
              onChange={(afterHours) => set({ afterHours })}
            />
            {values.afterHours === 'notice' ? (
              <Field>
                <FieldLabel htmlFor={fieldId('after_hours_notice')}>{t('notice')}</FieldLabel>
                <Textarea
                  id={fieldId('after_hours_notice')}
                  value={values.afterHoursNotice}
                  rows={3}
                  disabled={locked}
                  onChange={(e) => set({ afterHoursNotice: e.target.value })}
                />
                <FieldDescription>{t('noticeHint')}</FieldDescription>
              </Field>
            ) : null}
          </>
        ) : null}
      </Card>
    </Section>
  )
}
