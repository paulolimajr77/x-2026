'use client'
// "Quem é este agente", "A inteligência que ele usa" e "Por qual número ele atende" (B7Config1).
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ModelPicker } from '@/components/settings/ai/ModelPicker'
import type { CredentialOption } from '@/components/settings/ai/view'
import { Card } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { AgentChannel } from '@/lib/ai/agents/read'
import { PROMPT_MAX } from '@/lib/ai/agents/validation'
import { fieldId, Section, Segmented, SwitchRow, Tag, type SectionProps } from './parts'

export function IdentitySection({ values, set, locked }: SectionProps) {
  const t = useTranslations('agents.full')
  const over = values.systemPrompt.length > PROMPT_MAX
  return (
    <Section id="identity" title={t('identity.title')}>
      <Card className="gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('identity.card')}</h3>
        <Field>
          <FieldLabel htmlFor={fieldId('displayName')}>{t('identity.displayName')}</FieldLabel>
          <Input
            id={fieldId('displayName')}
            value={values.displayName}
            maxLength={60}
            disabled={locked}
            onChange={(e) => set({ displayName: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={fieldId('systemPrompt')}>{t('identity.instructions')}</FieldLabel>
          {/* Sem maxLength: texto colado não é cortado; o contador avisa e o Zod recusa. */}
          <Textarea
            id={fieldId('systemPrompt')}
            value={values.systemPrompt}
            rows={9}
            disabled={locked}
            aria-invalid={over}
            onChange={(e) => set({ systemPrompt: e.target.value })}
          />
          <FieldDescription className={over ? 'text-destructive' : undefined}>
            {t('identity.count', { count: values.systemPrompt.length, max: PROMPT_MAX })}
          </FieldDescription>
        </Field>
      </Card>
    </Section>
  )
}

export function ModelSection({
  values,
  set,
  locked,
  credentials,
}: SectionProps & { credentials: CredentialOption[] }) {
  const t = useTranslations('agents.full')
  const own = values.model !== null
  const credential = credentials.find((c) => c.id === values.model?.credentialId)
  const pickCredential = (id: string) => {
    const next = credentials.find((c) => c.id === id)
    set({ model: next ? { credentialId: next.id, provider: next.provider, model: '' } : null })
  }
  return (
    <Section id="model" title={t('model.title')}>
      <Card className="gap-4 p-5">
        <h3 className="text-lg font-bold text-ink">{t('model.card')}</h3>
        <Segmented
          id="model"
          label={t('model.use')}
          value={own ? 'own' : 'point'}
          disabled={locked}
          options={[
            { value: 'point', label: t('model.point') },
            { value: 'own', label: t('model.own') },
          ]}
          onChange={(value) =>
            set({
              model:
                value === 'point'
                  ? null
                  : credentials[0]
                    ? {
                        credentialId: credentials[0].id,
                        provider: credentials[0].provider,
                        model: '',
                      }
                    : null,
            })
          }
        />
        <p className="text-xs text-muted-foreground">{t('model.hint')}</p>
        {own ? (
          <div className="grid gap-4 desk:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={fieldId('credentialId')}>{t('model.key')}</FieldLabel>
              <NativeSelect
                id={fieldId('credentialId')}
                value={values.model?.credentialId ?? ''}
                disabled={locked}
                onChange={(e) => pickCredential(e.target.value)}
              >
                {credential ? null : (
                  <NativeSelectOption value="">{t('model.noKey')}</NativeSelectOption>
                )}
                {credentials.map((c) => (
                  <NativeSelectOption key={c.id} value={c.id}>
                    {c.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={fieldId('model')}>{t('model.model')}</FieldLabel>
              <div id={fieldId('model')}>
                <ModelPicker
                  label={t('model.model')}
                  credential={credential}
                  value={values.model?.model ?? ''}
                  onChange={(model) =>
                    set({ model: values.model ? { ...values.model, model } : null })
                  }
                  testId="agent-model-picker"
                />
              </div>
            </Field>
          </div>
        ) : null}
        <Link href="/ia/provedores" className="text-sm underline">
          {t('model.link')}
        </Link>
      </Card>
    </Section>
  )
}

export function NumberSection({
  values,
  set,
  locked,
  channels,
}: SectionProps & { channels: AgentChannel[] }) {
  const t = useTranslations('agents.full')
  const toggle = (id: string, on: boolean) =>
    set({
      channelIds: on
        ? [...values.channelIds, id].sort()
        : values.channelIds.filter((x) => x !== id),
    })
  return (
    <Section id="number" title={t('number.title')}>
      <Card className="gap-3 p-5">
        <div>
          <h3 className="text-lg font-bold text-ink">{t('number.card')}</h3>
          <p className="text-sm text-muted-foreground">{t('number.hint')}</p>
        </div>
        {channels.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('number.none')}</p>
        ) : (
          channels.map((channel) => (
            <SwitchRow
              key={channel.id}
              id={`channel-${channel.id}`}
              label={channel.name}
              hint={channel.connected ? t('number.connected') : t('number.offline')}
              checked={values.channelIds.includes(channel.id)}
              disabled={locked}
              onChange={(on) => toggle(channel.id, on)}
            />
          ))
        )}
        <SwitchRow
          id="groups"
          label={t('number.groups')}
          hint={t('number.alwaysOn')}
          tag={<Tag>{t('always')}</Tag>}
        />
        <SwitchRow
          id="self"
          label={t('number.self')}
          hint={t('number.alwaysOn')}
          tag={<Tag>{t('always')}</Tag>}
        />
      </Card>
    </Section>
  )
}
