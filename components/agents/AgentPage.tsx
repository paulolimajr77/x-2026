'use client'
// Página do agente (B7Simples, B7Versoes): cabeçalho fixo, aviso de rascunho, abas Configuração
// (editor Simples) e Desempenho (histórico de versões).
import { Check, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Orbit } from '@/components/layout/Orbit'
import type { CredentialOption } from '@/components/settings/ai/view'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { AgentDetail } from '@/lib/ai/agents/read'
import { formatInstant } from '@/lib/dates'
import { AgentHeaderActions } from './AgentHeaderActions'
import { AssistedBanner } from './AssistedBanner'
import { PerformanceSoon } from './PerformanceSoon'
import { FullEditor } from './full/FullEditor'
import type { Guardrails } from './full/LayersCard'
import type { PromiseLimits } from './full/PromiseCard'
import { PublishDialog } from './PublishDialog'
import { editorValues, hasAdvanced, type EditorValues } from '@/lib/ai/agents/form'
import { SimpleEditor } from './SimpleEditor'
import { VersionHistory } from './VersionHistory'

type Editor = 'simple' | 'full'
const EDITOR_KEY = 'clinic-ai:agent-editor'
const EDITOR_EVENT = 'clinic-ai:agent-editor-change'

/** A última escolha da pessoa neste navegador (só serve para ligar o Completo). */
function useStoredEditor(): [Editor | null, (next: Editor) => void] {
  const stored = useSyncExternalStore(
    (notify) => {
      window.addEventListener(EDITOR_EVENT, notify)
      window.addEventListener('storage', notify)
      return () => {
        window.removeEventListener(EDITOR_EVENT, notify)
        window.removeEventListener('storage', notify)
      }
    },
    () => window.localStorage.getItem(EDITOR_KEY),
    () => null,
  )
  const choose = (next: Editor) => {
    window.localStorage.setItem(EDITOR_KEY, next)
    window.dispatchEvent(new Event(EDITOR_EVENT))
  }
  return [stored === 'full' || stored === 'simple' ? stored : null, choose]
}

export function AgentPage({
  agent,
  timezone,
  canEdit,
  canPublish,
  canKeys,
  credentials,
  sources,
  disclosureText,
  promiseLimits,
  guardrails,
  currency,
}: {
  agent: AgentDetail
  timezone: string
  canEdit: boolean
  canPublish: boolean
  /** Administrador da clínica com a permissão de publicar. */
  canKeys: boolean
  credentials: CredentialOption[]
  sources: { id: string; name: string }[]
  /** Texto de apresentação da IA, da clínica (2.13). */
  disclosureText: string
  /** Desconto máximo e menor preço que a IA pode citar, da clínica (2.13). */
  promiseLimits: PromiseLimits
  guardrails: Guardrails
  currency: string
}) {
  const t = useTranslations('agents')
  const locale = useLocale()
  const [values, setValues] = useState<EditorValues>(() => editorValues(agent.base, agent.priority))
  // O editor recomeça quando a versão de base muda (rascunho novo ou regravado, por esta pessoa ou
  // por outra; voltar a uma versão). Regravar traz o texto como o banco o guardou (aparado).
  const stamp = `${agent.base?.id}:${agent.base?.updatedAt}:${agent.priority}`
  const [valuesFor, setValuesFor] = useState(stamp)
  if (valuesFor !== stamp) {
    setValuesFor(stamp)
    setValues(editorValues(agent.base, agent.priority))
  }
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  // Agente novo abre no Simples; quem já tem ajuste fora do Simples abre no Completo.
  const [stored, remember] = useStoredEditor()
  const advanced = hasAdvanced(values, agent.purpose)
  const editor: Editor = stored ?? (advanced ? 'full' : 'simple')
  const [scrollTo, setScrollTo] = useState<string | null>(null)
  // Erro de validação num campo escondido liga o Completo e rola até o campo.
  const goToField = (field: string) => {
    if (editor !== 'full') remember('full')
    setScrollTo(field)
  }
  useEffect(() => {
    if (!scrollTo) return
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`agent-field-${scrollTo}`)
      target?.scrollIntoView({ block: 'center' })
      target?.focus()
      setScrollTo(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [scrollTo, editor])
  const [publishing, setPublishing] = useState(false)
  const { published, draft } = agent
  const day = (iso: string) => formatInstant(iso, locale, timezone, 'dayMonth')
  const state = agent.paused ? 'paused' : published ? 'active' : 'unpublished'

  return (
    <>
      <Link href="/ia/agentes" className="text-sm text-ink underline">
        ‹ {t('title')}
      </Link>
      <header className="mt-2 flex flex-wrap items-end justify-between gap-4 pb-[18px]">
        <div className="min-w-0 max-tab:w-full">
          <h1 className="text-[1.75em] leading-tight font-bold break-words text-ink">
            {agent.name}
          </h1>
          <Orbit />
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={state === 'active' ? 'ok' : state === 'paused' ? 'warn' : 'neutral'}>
              {state === 'active' ? <Check aria-hidden="true" /> : null}
              {t(`state.${state}`)}
            </Badge>
            <span>
              {published?.publishedAt
                ? t('page.publishedOn', {
                    number: published.number,
                    date: day(published.publishedAt),
                  })
                : t('neverPublished')}
              {' · '}
              {t(`purpose.${agent.purpose}`)}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2.5 max-tab:w-full">
          <AgentHeaderActions agent={agent} canEdit={canEdit} />
          {canEdit || canPublish ? (
            <Button
              type="button"
              disabled={!canPublish}
              onClick={() => setPublishing(true)}
              className="max-desk:min-h-11"
            >
              {t('page.publish')}
            </Button>
          ) : null}
        </div>
      </header>

      {agent.mode === 'assisted' ? <AssistedBanner agentId={agent.id} canEdit={canEdit} /> : null}

      {published && draft ? (
        <Alert variant="warn" className="mb-4">
          <TriangleAlert aria-hidden="true" />
          <p>
            <strong>{t('page.draftWarning')}</strong>{' '}
            {t('page.draftWarningText', { number: published.number })}
          </p>
        </Alert>
      ) : null}

      <Tabs defaultValue="config" className="gap-5">
        <TabsList variant="line" aria-label={t('page.tabs')}>
          <TabsTrigger value="config">{t('page.config')}</TabsTrigger>
          <TabsTrigger value="performance">{t('page.performance')}</TabsTrigger>
        </TabsList>
        <TabsContent value="config">
          <div className="mb-4 flex flex-col gap-1.5">
            <span id="agent-editor-label" className="text-sm font-bold text-ink">
              {t('page.editor')}
            </span>
            <div
              role="group"
              aria-labelledby="agent-editor-label"
              className="flex w-fit rounded-lg bg-muted p-[3px]"
            >
              {(['simple', 'full'] as const).map((key) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={editor === key ? 'outline' : 'ghost'}
                  aria-pressed={editor === key}
                  onClick={() => remember(key)}
                  className="max-desk:min-h-11"
                >
                  {t(`page.editors.${key}`)}
                </Button>
              ))}
            </div>
          </div>
          {editor === 'simple' && advanced ? (
            <Alert variant="warn" className="mb-4">
              <TriangleAlert aria-hidden="true" />
              <p>{t('page.advancedNotice')}</p>
            </Alert>
          ) : null}
          {editor === 'full' ? (
            <FullEditor
              agent={agent}
              values={values}
              onChange={setValues}
              canEdit={canEdit}
              canKeys={canKeys}
              savedAt={savedAt ? formatInstant(savedAt, locale, timezone, 'time') : null}
              onSaved={() => setSavedAt(new Date())}
              onField={goToField}
              timezone={timezone}
              credentials={credentials}
              sources={sources}
              disclosureText={disclosureText}
              promiseLimits={promiseLimits}
              guardrails={guardrails}
              currency={currency}
            />
          ) : (
            <SimpleEditor
              agent={agent}
              values={values}
              onChange={setValues}
              canEdit={canEdit}
              savedAt={savedAt ? formatInstant(savedAt, locale, timezone, 'time') : null}
              onSaved={() => setSavedAt(new Date())}
              onField={goToField}
            />
          )}
        </TabsContent>
        <TabsContent value="performance">
          <VersionHistory
            agent={agent}
            canEdit={canEdit}
            canPublish={canPublish}
            dayOf={day}
            timezone={timezone}
          />
          <PerformanceSoon />
        </TabsContent>
      </Tabs>

      {publishing ? (
        <PublishDialog agent={agent} values={values} onClose={() => setPublishing(false)} />
      ) : null}
    </>
  )
}
