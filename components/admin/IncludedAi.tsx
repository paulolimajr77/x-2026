'use client'
// /admin › ficha da clínica › IA incluída: as chaves que são nossas e só desta clínica, o modelo
// padrão, os especialistas e a escolha uso a uso. Os blocos são os das telas de IA da clínica.
import { LockIcon, PlusIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useMemo, useState, useTransition } from 'react'
import {
  AddPanel,
  KeyCard,
  useSaveAndTest,
  type KeyActions,
} from '@/components/settings/ai/KeysView'
import { ModelPicker } from '@/components/settings/ai/ModelPicker'
import { DefaultForm } from '@/components/settings/ai/ProvidersView'
import { UseGroup } from '@/components/settings/ai/UseGroup'
import type { Choice, CredentialOption, UseView } from '@/components/settings/ai/view'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  deletePlatformAiCredential,
  savePlatformAiCredential,
  setPlatformAiChoice,
  setPlatformAiCredentialEnabled,
  testPlatformAiCredential,
} from '@/lib/admin/ai-actions'
import type { AiActionResult } from '@/lib/ai/catalog'
import {
  AI_POINTS,
  AI_ROLES,
  POINTS,
  PONTOS_SEM_CHAMADOR,
  providerServes,
  type AiPoint,
} from '@/lib/ai/points'
import type { IncludedAiView } from './included-ai-view'

// A busca na base indexa e pesquisa com o mesmo modelo: uma linha grava os dois usos.
// Ponto sem chamador não aparece: não há o que escolher (2.0r); volta quando a tarefa o liga.
const SPECIALISTS: readonly AiPoint[][] = (
  [['kb_index', 'kb_search'], ['audio_transcribe'], ['records_transcribe']] as AiPoint[][]
).filter((points) => !PONTOS_SEM_CHAMADOR.includes(points[0] as AiPoint))

function Specialists({
  uses,
  credentials,
  setPoint,
}: {
  uses: UseView[]
  credentials: CredentialOption[]
  setPoint: (fd: FormData) => Promise<AiActionResult>
}) {
  const t = useTranslations('adminAi.included')
  const tAi = useTranslations('aiSettings')
  const [drafts, setDrafts] = useState<Partial<Record<string, Choice>>>({})
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const rows = SPECIALISTS.flatMap((points) => {
    const use = uses.find((u) => u.point === points[0] && u.moduleOn)
    return use ? [{ points, use }] : []
  })
  const changed = rows.flatMap((row) => {
    const draft = drafts[row.use.point]
    return draft ? [{ ...row, draft }] : []
  })

  const save = () => {
    setError(null)
    startTransition(async () => {
      for (const { points, draft } of changed) {
        for (const point of points) {
          const fd = new FormData()
          fd.set('point', point)
          fd.set('credentialId', draft.credentialId)
          fd.set('model', draft.model)
          const result = await setPoint(fd)
          if (!result.ok) return setError(result.error ?? 'generic')
        }
      }
      setDrafts({})
    })
  }

  // Módulos desligados: não há especialista para escolher.
  if (rows.length === 0) return null

  return (
    <Card className="min-w-0" data-testid="ai-included-specialists">
      <CardContent className="flex flex-col gap-3">
        <h3 className="text-[1.1em] font-semibold">{t('specialists')}</h3>
        <p className="text-xs text-muted-foreground">{t('specialistsHint')}</p>
        {rows.map(({ points, use }) => {
          const name = points.length > 1 ? t('knowledge') : tAi(`points.${use.point}`)
          const value = drafts[use.point] ?? use.own ?? { credentialId: '', model: '' }
          const options = credentials.filter(
            (c) =>
              providerServes(use.point, c.provider) && (c.enabled || c.id === value.credentialId),
          )
          const set = (next: Choice) => setDrafts({ ...drafts, [use.point]: next })
          return (
            <div key={use.point} className="flex flex-col gap-1.5">
              <span className="font-semibold">{name}</span>
              <div className="grid gap-2 tab:grid-cols-2">
                <NativeSelect
                  className="w-full"
                  aria-label={tAi('group.keyOf', { point: name })}
                  value={value.credentialId}
                  onChange={(e) => set({ credentialId: e.target.value, model: '' })}
                >
                  <NativeSelectOption value="" disabled>
                    {tAi('picker.chooseKey')}
                  </NativeSelectOption>
                  {options.map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {c.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <ModelPicker
                  label={tAi('group.modelOf', { point: name })}
                  testId={`ai-specialist-${use.point}`}
                  point={use.point}
                  credential={options.find((c) => c.id === value.credentialId)}
                  value={value.model}
                  onChange={(model) => set({ ...value, model })}
                />
              </div>
            </div>
          )
        })}
        {error ? <Alert variant="danger">{tAi(`errors.${error}` as never)}</Alert> : null}
        <div className="flex justify-end">
          <Button
            type="button"
            className="min-h-11"
            disabled={pending || changed.length === 0 || changed.some((c) => !c.draft.model)}
            onClick={save}
          >
            {tAi('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function IncludedAi({
  orgId,
  view,
  allowance,
}: {
  orgId: string
  view: IncludedAiView
  /** O cartão da cota do mês (formulário do servidor). */
  allowance: React.ReactNode
}) {
  const t = useTranslations('adminAi.included')
  const tAi = useTranslations('aiSettings')
  const [adding, setAdding] = useState(false)
  const actions = useMemo(
    (): KeyActions => ({
      save: (fd) => savePlatformAiCredential(orgId, null, fd),
      setEnabled: (id, enabled) => setPlatformAiCredentialEnabled(orgId, id, enabled),
      remove: (id) => deletePlatformAiCredential(orgId, id),
      test: (id) => testPlatformAiCredential(orgId, id),
    }),
    [orgId],
  )
  const { keys, credentials, uses, orgDefault, followers } = view
  const { outcomes, setOutcome, onSaving } = useSaveAndTest(keys, actions.test)
  const setPoint = (fd: FormData) => setPlatformAiChoice(orgId, null, fd)
  const resetPoint = (point: AiPoint) => {
    const fd = new FormData()
    fd.set('point', point)
    fd.set('credentialId', '')
    fd.set('model', '')
    return setPoint(fd)
  }

  return (
    <section
      id="ia-incluida"
      aria-labelledby="ia-incluida-title"
      className="mt-6 flex flex-col gap-4"
      data-testid="ai-included"
    >
      <h2 id="ia-incluida-title" className="text-[1.3em] font-semibold">
        {t('title')}
      </h2>
      <Alert variant="ai" role="note">
        <LockIcon aria-hidden="true" />
        <span>{t.rich('notice', { b: (chunks) => <strong>{chunks}</strong> })}</span>
      </Alert>
      <Alert role="note">
        <span>{t('ptNotice')}</span>
      </Alert>
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <Card className="min-w-0" data-testid="ai-included-keys">
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[1.1em] font-semibold">{t('keys')}</h3>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => setAdding(true)}
                data-testid="ai-key-add"
              >
                <PlusIcon aria-hidden="true" />
                {tAi('keysPage.add')}
              </Button>
            </div>
            {keys.length === 0 ? (
              <p className="text-muted-foreground">{tAi('keysPage.empty')}</p>
            ) : null}
            {keys.map((item) => (
              <KeyCard
                key={item.id}
                item={item}
                followers={followers}
                outcome={outcomes[item.id]}
                setOutcome={(outcome) => setOutcome(item.id, outcome)}
                actions={actions}
              />
            ))}
          </CardContent>
        </Card>
        {allowance}
        <Card className="min-w-0" data-testid="ai-included-default">
          <CardContent className="flex flex-col gap-3">
            <h3 className="text-[1.1em] font-semibold">{tAi('default.title')}</h3>
            <p className="text-xs text-muted-foreground">
              {t('defaultScope', { count: followers, total: AI_POINTS.length })}
            </p>
            <DefaultForm
              key={`${orgDefault?.credentialId}:${orgDefault?.model}`}
              saved={orgDefault}
              credentials={credentials}
              save={(fd) => {
                fd.set('point', '')
                return setPoint(fd)
              }}
              included
            />
          </CardContent>
        </Card>
        <Specialists uses={uses} credentials={credentials} setPoint={setPoint} />
      </div>
      <div className="grid gap-4 tab:grid-cols-2">
        {AI_ROLES.map((role) => (
          <UseGroup
            key={role}
            role={role}
            uses={uses.filter((u) => POINTS[u.point].role === role)}
            credentials={credentials}
            canEdit
            actions={{ setPoint, resetPoint }}
            included
          />
        ))}
      </div>
      {adding ? (
        <AddPanel onClose={() => setAdding(false)} onSaving={onSaving} save={actions.save} />
      ) : null}
    </section>
  )
}
