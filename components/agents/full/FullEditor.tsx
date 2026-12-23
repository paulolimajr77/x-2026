'use client'
// Editor Completo (B7Config1–3, B7CelConfig): uma página só, com atalhos "Nesta página". Lê e grava
// o mesmo estado do Simples (lib/ai/agents/form.ts). Guardar grava o rascunho; o que está no ar só
// muda ao publicar. "Descartar alterações" volta ao último rascunho guardado, com confirmação.
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useSyncExternalStore } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import type { CredentialOption } from '@/components/settings/ai/view'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { editorValues, unsaved, type EditorValues, type FormSettings } from '@/lib/ai/agents/form'
import type { AgentDetail } from '@/lib/ai/agents/read'
import { useSaveDraft } from '../use-save-draft'
import { AfterBookingSection } from './AfterBookingSection'
import { sectionId } from './parts'
import { HandoffSection } from './HandoffSection'
import { DisclosureCard } from './DisclosureCard'
import { LayersCard, type Guardrails } from './LayersCard'
import { PromiseCard, type PromiseLimits } from './PromiseCard'
import { SafetySection } from './SafetySection'
import { MaterialsSection, StyleSection } from './StyleSection'
import { ToolsSection } from './ToolsSection'
import { TriggerSection } from './TriggerSection'
import { IdentitySection, ModelSection, NumberSection } from './WhoSection'

export const FULL_SECTIONS = [
  'identity',
  'model',
  'number',
  'trigger',
  'tools',
  'handoff',
  'style',
  'materials',
  'after',
  'safety',
] as const

const noSubscription = () => () => {}
const FORM = 'agent-full'

export function FullEditor({
  agent,
  values,
  onChange,
  canEdit,
  canKeys,
  savedAt,
  onSaved,
  onField,
  timezone,
  credentials,
  sources,
  disclosureText,
  promiseLimits,
  guardrails,
  currency,
}: {
  agent: AgentDetail
  values: EditorValues
  onChange: (values: EditorValues) => void
  canEdit: boolean
  /** Administrador da clínica com a permissão de publicar: as chaves da clínica só são dele. */
  canKeys: boolean
  savedAt: string | null
  onSaved: () => void
  onField: (field: string) => void
  timezone: string
  credentials: CredentialOption[]
  sources: { id: string; name: string }[]
  disclosureText: string
  promiseLimits: PromiseLimits
  guardrails: Guardrails
  currency: string
}) {
  const t = useTranslations('agents.full')
  const te = useTranslations('agents.editor')
  const { save, pending, error } = useSaveDraft({ agent, values, onSaved, onField })
  const [discarding, setDiscarding] = useState(false)
  const changed = unsaved(agent, values)
  const ready = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  )
  const locked = !canEdit || !ready || pending
  const set = (patch: Partial<EditorValues>) => onChange({ ...values, ...patch })
  const setS = (patch: Partial<FormSettings>) =>
    onChange({ ...values, s: { ...values.s, ...patch } })
  const props = { values, set, setS, locked }

  return (
    <form
      id={FORM}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
      className="flex flex-col gap-5"
    >
      {savedAt ? (
        <p className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
          <Check aria-hidden="true" className="size-3.5" />
          {te('savedAt', { time: savedAt })}
        </p>
      ) : null}
      <nav aria-label={t('nav')} className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('navLabel')}</span>
        {FULL_SECTIONS.map((key) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant="outline"
            className="rounded-full max-desk:min-h-11"
            onClick={() =>
              document
                .getElementById(sectionId(key))
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
          >
            {t(`sections.${key}`)}
          </Button>
        ))}
      </nav>
      <IdentitySection {...props} />
      <ModelSection {...props} credentials={credentials} />
      <NumberSection {...props} channels={agent.channels} />
      <TriggerSection {...props} origins={agent.originChannels} />
      <ToolsSection {...props} />
      <HandoffSection {...props} />
      <StyleSection {...props} />
      <MaterialsSection {...props} sources={sources} ready={agent.knowledgeReady} />
      <AfterBookingSection
        {...props}
        agent={agent}
        canKeys={canKeys}
        dirty={changed}
        timezone={timezone}
      />
      <SafetySection {...props}>
        <DisclosureCard text={disclosureText} canEdit={canKeys} />
        <PromiseCard limits={promiseLimits} currency={currency} canEdit={canKeys} />
        <LayersCard guardrails={guardrails} canEdit={canKeys} />
      </SafetySection>
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {canEdit ? (
        <div className="flex flex-wrap justify-end gap-2.5 max-tab:*:flex-1">
          <Button
            type="button"
            variant="ghost"
            disabled={!changed || pending}
            onClick={() => setDiscarding(true)}
          >
            {te('discard')}
          </Button>
          <Button type="submit" disabled={!changed || pending}>
            {te('save')}
          </Button>
        </div>
      ) : null}
      {discarding ? (
        <ConfirmDialog
          title={t('discardTitle')}
          description={t('discardText')}
          confirmLabel={te('discard')}
          onConfirm={() => {
            onChange(editorValues(agent.base, agent.priority))
            setDiscarding(false)
          }}
          onClose={() => setDiscarding(false)}
          pending={false}
          error={null}
        />
      ) : null}
    </form>
  )
}
