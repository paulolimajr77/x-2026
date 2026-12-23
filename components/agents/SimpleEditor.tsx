'use client'
// Editor Simples (B7Simples, "O essencial"): nome com que se apresenta, número onde responde e
// instruções. Guardar grava o rascunho; o que está no ar só muda ao publicar.
import { Check } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { editorValues, unsaved, type EditorValues } from '@/lib/ai/agents/form'
import { semEfeito } from '@/lib/ai/agents/leitores'
import type { AgentDetail } from '@/lib/ai/agents/read'
import { PROMPT_MAX } from '@/lib/ai/agents/validation'
import { Help, SoonTag } from './full/parts'
import { useSaveDraft } from './use-save-draft'

const FORM = 'agent-simple'
const noSubscription = () => () => {}

export function SimpleEditor({
  agent,
  values,
  onChange,
  canEdit,
  savedAt,
  onSaved,
  onField,
}: {
  agent: AgentDetail
  values: EditorValues
  onChange: (values: EditorValues) => void
  canEdit: boolean
  savedAt: string | null
  onSaved: () => void
  onField: (field: string) => void
}) {
  const t = useTranslations('agents.editor')
  const { save: saveDraft, pending, error } = useSaveDraft({ agent, values, onSaved, onField })
  const changed = unsaved(agent, values)
  // Campo travado até o React assumir a página: texto digitado antes se misturava com o gravado.
  const ready = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  )
  // Também travado enquanto guarda: a atualização da página apagaria o que se digitasse no meio.
  const locked = !canEdit || !ready || pending
  const noKnowledge = semEfeito('knowledge_scope')
  const set = (patch: Partial<EditorValues>) => onChange({ ...values, ...patch })
  const toggleChannel = (id: string, on: boolean) =>
    set({
      channelIds: on
        ? [...values.channelIds, id].sort()
        : values.channelIds.filter((x) => x !== id),
    })

  const save = (event: React.FormEvent) => {
    event.preventDefault()
    saveDraft()
  }

  return (
    <form id={FORM} noValidate onSubmit={save} className="flex flex-col gap-4">
      {savedAt ? (
        <p className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
          <Check aria-hidden="true" className="size-3.5" />
          {t('savedAt', { time: savedAt })}
        </p>
      ) : null}
      <div className="grid max-w-6xl items-start gap-4 desk:grid-cols-2">
        <Card className="gap-4 p-5">
          <h2 className="text-lg font-bold text-ink">{t('essentials')}</h2>
          <Field>
            <FieldLabel htmlFor={'agent-field-displayName'}>{t('displayName')}</FieldLabel>
            <Input
              id={'agent-field-displayName'}
              value={values.displayName}
              maxLength={60}
              disabled={locked}
              onChange={(e) => set({ displayName: e.target.value })}
            />
          </Field>
          <FieldSet>
            <FieldLegend variant="label">{t('channels')}</FieldLegend>
            {agent.channels.length === 0 ? (
              <FieldDescription>{t('noChannels')}</FieldDescription>
            ) : (
              agent.channels.map((channel) => (
                <Field key={channel.id} orientation="horizontal">
                  <Checkbox
                    id={`${FORM}-ch-${channel.id}`}
                    checked={values.channelIds.includes(channel.id)}
                    disabled={locked}
                    onCheckedChange={(on) => toggleChannel(channel.id, on === true)}
                  />
                  <FieldLabel htmlFor={`${FORM}-ch-${channel.id}`} className="font-normal">
                    {channel.connected ? channel.name : `${channel.name} · ${t('offline')}`}
                  </FieldLabel>
                </Field>
              ))
            )}
          </FieldSet>
          <Field>
            <FieldLabel htmlFor={'agent-field-systemPrompt'}>{t('instructions')}</FieldLabel>
            <Textarea
              id={'agent-field-systemPrompt'}
              value={values.systemPrompt}
              maxLength={PROMPT_MAX}
              rows={8}
              disabled={locked}
              onChange={(e) => set({ systemPrompt: e.target.value })}
            />
            <FieldDescription>
              {t('instructionsHint', { count: values.systemPrompt.length, max: PROMPT_MAX })}
            </FieldDescription>
          </Field>
          {error ? <Alert variant="danger">{error}</Alert> : null}
        </Card>
        <Card className="gap-4 p-5">
          <h2 className="text-lg font-bold text-ink">{t('materials')}</h2>
          <Field orientation="horizontal" className="justify-between border-t pt-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1">
                <FieldLabel htmlFor={`${FORM}-knowledge`}>{t('useKnowledge')}</FieldLabel>
                <Help label={t('useKnowledge')} text={t('useKnowledgeHelp')} soon={noKnowledge} />
              </div>
              <FieldDescription>
                {t('knowledgeReady', { count: agent.knowledgeReady })}{' '}
                <Link href="/ia/conhecimento" className="underline">
                  {t('knowledgeLink')}
                </Link>
              </FieldDescription>
            </div>
            <div className="flex flex-none items-center gap-2">
              {noKnowledge ? <SoonTag /> : null}
              <Switch
                id={`${FORM}-knowledge`}
                checked={values.useKnowledge}
                disabled={locked || noKnowledge}
                onCheckedChange={(on) => set({ useKnowledge: on })}
              />
            </div>
          </Field>
          {values.useKnowledge ? (
            <Field orientation="horizontal" className="justify-between border-t pt-4">
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <FieldLabel htmlFor={`${FORM}-knowledge-required`}>
                  {t('requireKnowledge')}
                </FieldLabel>
                <Help
                  label={t('requireKnowledge')}
                  text={t('requireKnowledgeHelp')}
                  soon={semEfeito('knowledge_required')}
                />
              </div>
              <Switch
                id={`${FORM}-knowledge-required`}
                checked={values.knowledgeRequired}
                disabled={locked || semEfeito('knowledge_required')}
                onCheckedChange={(on) => set({ knowledgeRequired: on })}
              />
            </Field>
          ) : null}
        </Card>
      </div>
      {canEdit ? (
        <div className="flex max-w-6xl flex-wrap justify-end gap-2.5 max-tab:*:flex-1">
          <Button
            type="button"
            variant="ghost"
            disabled={!changed || pending}
            onClick={() => onChange(editorValues(agent.base, agent.priority))}
          >
            {t('discard')}
          </Button>
          <Button type="submit" disabled={!changed || pending}>
            {t('save')}
          </Button>
        </div>
      ) : null}
    </form>
  )
}
