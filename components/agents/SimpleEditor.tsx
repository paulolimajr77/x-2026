'use client'
// Editor Simples (B7Simples, "O essencial"): nome com que se apresenta, número onde responde e
// instruções. Guardar grava o rascunho; o que está no ar só muda ao publicar.
import { Check } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useSyncExternalStore, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { saveAgentDraft } from '@/lib/ai/agents/actions'
import { mesmoRascunho } from '@/lib/ai/agents/mesmo-rascunho'
import type { AgentDetail, AgentVersion } from '@/lib/ai/agents/read'
import { PROMPT_MAX } from '@/lib/ai/agents/validation'
import { useAgentError } from './use-agent-error'

export type EditorValues = {
  displayName: string
  systemPrompt: string
  channelIds: string[]
  /** "Usar a base de conhecimento": ligado = o agente lê os materiais da clínica. */
  useKnowledge: boolean
}

export const editorValues = (version: AgentVersion | null): EditorValues => ({
  displayName: version?.displayName ?? '',
  systemPrompt: version?.systemPrompt ?? '',
  channelIds: [...(version?.channelIds ?? [])].sort(),
  useKnowledge: (version?.knowledgeScope ?? 'off') !== 'off',
})

/**
 * O que vai para o banco: o modelo continua o da versão de base (a escolha é da 2.10). Ligar a
 * base de conhecimento = todos os materiais; quem já lia só alguns (editor completo) continua assim.
 */
export const draftOf = (agent: AgentDetail, values: EditorValues) => {
  const { useKnowledge, ...rest } = values
  const before = agent.base?.knowledgeScope ?? 'off'
  return {
    ...rest,
    model: agent.base?.model ?? null,
    knowledgeScope: useKnowledge
      ? before === 'off'
        ? ('all' as const)
        : before
      : ('off' as const),
  }
}

export const unsaved = (agent: AgentDetail, values: EditorValues) =>
  !mesmoRascunho(values, editorValues(agent.base))

const FORM = 'agent-simple'
const noSubscription = () => () => {}

export function SimpleEditor({
  agent,
  values,
  onChange,
  canEdit,
  savedAt,
  onSaved,
}: {
  agent: AgentDetail
  values: EditorValues
  onChange: (values: EditorValues) => void
  canEdit: boolean
  savedAt: string | null
  onSaved: () => void
}) {
  const t = useTranslations('agents.editor')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const changed = unsaved(agent, values)
  // Campo travado até o React assumir a página: texto digitado antes se misturava com o gravado.
  const ready = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  )
  // Também travado enquanto guarda: a atualização da página apagaria o que se digitasse no meio.
  const locked = !canEdit || !ready || pending
  const set = (patch: Partial<EditorValues>) => onChange({ ...values, ...patch })
  const toggleChannel = (id: string, on: boolean) =>
    set({
      channelIds: on
        ? [...values.channelIds, id].sort()
        : values.channelIds.filter((x) => x !== id),
    })

  const save = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    startTransition(async () => {
      const result = await saveAgentDraft(
        clinic,
        agent.id,
        agent.draft?.id ?? null,
        draftOf(agent, values),
        agent.draft?.updatedAt ?? null,
      )
      if (!result.ok) return setError(message(result.error))
      onSaved()
      // Dentro da transição: os campos só destravam com a página já atualizada.
      startTransition(() => router.refresh())
    })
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
            <FieldLabel htmlFor={`${FORM}-name`}>{t('displayName')}</FieldLabel>
            <Input
              id={`${FORM}-name`}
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
            <FieldLabel htmlFor={`${FORM}-prompt`}>{t('instructions')}</FieldLabel>
            <Textarea
              id={`${FORM}-prompt`}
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
              <FieldLabel htmlFor={`${FORM}-knowledge`}>{t('useKnowledge')}</FieldLabel>
              <FieldDescription>
                {t('knowledgeReady', { count: agent.knowledgeReady })}{' '}
                <Link href="/ia/conhecimento" className="underline">
                  {t('knowledgeLink')}
                </Link>
              </FieldDescription>
            </div>
            <Switch
              id={`${FORM}-knowledge`}
              checked={values.useKnowledge}
              disabled={locked}
              onCheckedChange={(on) => set({ useKnowledge: on })}
            />
          </Field>
        </Card>
      </div>
      {canEdit ? (
        <div className="flex max-w-6xl flex-wrap justify-end gap-2.5 max-tab:*:flex-1">
          <Button
            type="button"
            variant="ghost"
            disabled={!changed || pending}
            onClick={() => onChange(editorValues(agent.base))}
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
