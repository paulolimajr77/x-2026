'use client'
// Um grupo de usos (por papel): o que está em uso e, na configuração avançada, a escolha uso a uso.
import { ChevronDownIcon, ChevronUpIcon, LockIcon, TriangleAlertIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { AiActionResult } from '@/lib/ai/catalog'
import type { OriginLabel } from '@/lib/ai/choice'
import { HelpTip } from '@/components/ui/help-tip'
import {
  POINTS,
  PONTOS_SEM_CHAMADOR,
  PONTOS_SO_NO_TESTE,
  providerServes,
  type AiPoint,
  type AiRole,
} from '@/lib/ai/points'
import { ModelPicker } from './ModelPicker'
import type { Choice, CredentialOption, UseView } from './view'

const BADGE: Record<OriginLabel, 'brand' | 'neutral' | 'ai' | 'warn'> = {
  point: 'brand',
  orgDefault: 'neutral',
  included: 'ai',
  includedByPlatform: 'ai',
  attention: 'warn',
  moduleOff: 'neutral',
}

export function OriginBadge({ label }: { label: OriginLabel }) {
  const t = useTranslations('aiSettings.origin')
  return <Badge variant={BADGE[label]}>{t(label)}</Badge>
}

function IncludedOrigin({ use }: { use: UseView }) {
  const t = useTranslations('aiSettings.origin')
  if (use.label === 'attention') return <OriginBadge label="attention" />
  return use.own?.fromPoint ? (
    <OriginBadge label="point" />
  ) : (
    <Badge variant="neutral">{t('platformDefault')}</Badge>
  )
}

/** Linhas de um uso ainda não gravadas; só as que mudaram. */
type Drafts = Partial<Record<string, Choice>>

export function UseGroup({
  role,
  uses,
  credentials,
  canEdit,
  actions,
  included,
}: {
  role: AiRole
  uses: UseView[]
  credentials: CredentialOption[]
  canEdit: boolean
  actions: {
    setPoint: (fd: FormData) => Promise<AiActionResult>
    resetPoint: (point: AiPoint) => Promise<AiActionResult>
  }
  /** IA incluída (/admin): a coluna do meio é a origem da escolha da plataforma. */
  included?: boolean
}) {
  const t = useTranslations('aiSettings')
  const tModules = useTranslations('admin.modulesNames')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [drafts, setDrafts] = useState<Drafts>({})
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()

  const list = (items: string[]) => new Intl.ListFormat(locale).format(items)
  // Ponto que nenhum código chama ainda fica "Em breve": não entra na conta do que está em uso.
  const soon = (point: AiPoint) => PONTOS_SEM_CHAMADOR.includes(point)
  const allSoon = uses.every((u) => soon(u.point))
  const on = uses.filter((u) => u.moduleOn && !soon(u.point))
  const offModules = [
    ...new Set(
      uses.filter((u) => !u.moduleOn && !soon(u.point)).map((u) => POINTS[u.point].module),
    ),
  ]
  const moduleNames = (keys: string[]) =>
    new Intl.ListFormat(locale, { type: 'disjunction' }).format(
      keys.map((k) => tModules(k as never)),
    )
  const models = [...new Set(on.flatMap((u) => (u.now ? [u.now.model] : [])))]
  const allIncluded = on.length > 0 && on.every((u) => u.now?.source === 'included')
  const attention = on.filter((u) => u.label === 'attention').length
  // Especialista que hoje só tem a IA incluída: acabada a cota, fica sem modelo.
  const afterQuota = on.some(
    (u) => POINTS[u.point].specialist && !u.own && u.now?.source === 'included',
  )
  const quotaKey = role === 'memory' || role === 'media' ? role : 'other'
  const chosen = on.filter((u) => u.own?.fromPoint)

  const changed = Object.entries(drafts) as [string, Choice][]
  const incomplete = changed.some(([, d]) => !d.credentialId || !d.model)

  const save = () => {
    setError(null)
    startTransition(async () => {
      for (const [point, draft] of changed) {
        const fd = new FormData()
        fd.set('point', point)
        fd.set('credentialId', draft.credentialId)
        fd.set('model', draft.model)
        const result = await actions.setPoint(fd)
        if (!result.ok) return setError(result.error ?? 'generic')
      }
      setDrafts({})
    })
  }

  const reset = () => {
    setConfirming(false)
    setError(null)
    startTransition(async () => {
      for (const use of chosen) {
        const result = await actions.resetPoint(use.point)
        if (!result.ok) return setError(result.error ?? 'generic')
      }
      setDrafts({})
    })
  }

  return (
    <Card
      data-testid={`ai-group-${role}`}
      className={`min-w-0 ${open ? 'tab:col-span-2' : ''} ${on.length === 0 ? 'border-dashed bg-muted' : ''}`}
    >
      <CardContent className="flex h-full flex-col items-start gap-3">
        <div>
          <h2 className="text-[1.1em] font-semibold">{t(`roles.${role}.title`)}</h2>
          <p className="text-xs text-muted-foreground">{t(`roles.${role}.hint`)}</p>
        </div>
        {allSoon ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Badge variant="neutral">{t('group.soon')}</Badge>
            {t('group.allSoon')}
          </p>
        ) : on.length === 0 ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <LockIcon aria-hidden="true" className="size-4 flex-none" />
            {t('group.moduleOff', { module: moduleNames(offModules) })}
          </p>
        ) : (
          <p className="flex flex-wrap items-center gap-2 break-all">
            <span>
              {t('group.using')} <strong>{models.length ? list(models) : '—'}</strong>
            </span>
            {allIncluded && !included ? <Badge variant="ai">{t('origin.included')}</Badge> : null}
          </p>
        )}
        {attention > 0 ? (
          <Alert variant="warn" data-testid="ai-group-attention">
            <TriangleAlertIcon aria-hidden="true" />
            <span>{t('group.attention', { count: attention })}</span>
          </Alert>
        ) : null}
        {afterQuota ? (
          <Alert variant="warn">
            <TriangleAlertIcon aria-hidden="true" />
            <span>{t(`group.afterQuota.${quotaKey}`)}</span>
          </Alert>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="mt-auto h-auto min-h-11 whitespace-normal"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          data-testid={`ai-advanced-${role}`}
        >
          {open ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
          {t(open ? 'group.hideAdvanced' : 'group.advanced', { count: uses.length })}
        </Button>

        {open ? (
          <ul className="w-full">
            {uses.map((use) => {
              const name = t(`points.${use.point}`)
              const value = drafts[use.point] ?? use.own ?? { credentialId: '', model: '' }
              const options = credentials.filter(
                (c) =>
                  providerServes(use.point, c.provider) &&
                  (c.enabled || c.id === value.credentialId),
              )
              const credential = options.find((c) => c.id === value.credentialId)
              const set = (next: Choice) => setDrafts({ ...drafts, [use.point]: next })
              return (
                <li
                  key={use.point}
                  data-testid={`ai-point-${use.point}`}
                  className={`grid gap-2.5 border-t py-3.5 desk:grid-cols-[minmax(0,1fr)_minmax(0,.8fr)_minmax(0,1.5fr)] desk:gap-4 ${use.moduleOn ? '' : 'opacity-60'}`}
                >
                  <div>
                    <h3 className="font-semibold">{name}</h3>
                    <p className="text-xs text-muted-foreground">{t(`pointHints.${use.point}`)}</p>
                    {PONTOS_SO_NO_TESTE.includes(use.point) ? (
                      <p className="text-xs text-muted-foreground">{t('group.onlyTest')}</p>
                    ) : null}
                  </div>
                  {soon(use.point) ? (
                    <p className="flex items-center gap-2 text-muted-foreground desk:col-span-2">
                      <Badge variant="neutral">{t('group.soon')}</Badge>
                      <HelpTip label={name}>{t('group.soonHelp')}</HelpTip>
                    </p>
                  ) : use.moduleOn ? (
                    <>
                      <div className="flex min-w-0 flex-col items-start gap-1.5">
                        <span className="text-xs font-bold text-muted-foreground uppercase">
                          {t(included ? 'group.origin' : 'group.now')}
                        </span>
                        {included ? (
                          <IncludedOrigin use={use} />
                        ) : (
                          <>
                            <strong className="break-all">{use.now?.model ?? '—'}</strong>
                            <OriginBadge label={use.label} />
                          </>
                        )}
                      </div>
                      <div className="flex min-w-0 flex-col items-start gap-1.5">
                        <span className="text-xs font-bold text-muted-foreground uppercase">
                          {t(included ? 'group.keyAndModel' : 'group.withOwnKeys')}
                        </span>
                        {canEdit ? (
                          <div className="grid w-full gap-2 tab:grid-cols-2">
                            <NativeSelect
                              className="w-full"
                              aria-label={t('group.keyOf', { point: name })}
                              data-testid="ai-point-key"
                              value={value.credentialId}
                              onChange={(e) => set({ credentialId: e.target.value, model: '' })}
                            >
                              <NativeSelectOption value="" disabled>
                                {t('picker.chooseKey')}
                              </NativeSelectOption>
                              {options.map((c) => (
                                <NativeSelectOption key={c.id} value={c.id}>
                                  {c.label}
                                </NativeSelectOption>
                              ))}
                            </NativeSelect>
                            <ModelPicker
                              label={t('group.modelOf', { point: name })}
                              testId="ai-point-model"
                              point={use.point}
                              credential={credential}
                              value={value.model}
                              onChange={(model) => set({ ...value, model })}
                            />
                          </div>
                        ) : (
                          <p className="break-all">
                            {credential ? `${credential.label} · ${value.model}` : '—'}
                          </p>
                        )}
                        {use.own && !included ? (
                          <OriginBadge label={use.own.fromPoint ? 'point' : 'orgDefault'} />
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <p className="flex items-center gap-2 text-muted-foreground desk:col-span-2">
                      <LockIcon aria-hidden="true" className="size-4 flex-none" />
                      {t('group.moduleOff', {
                        module: tModules(POINTS[use.point].module as never),
                      })}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}

        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        {open && canEdit && on.length > 0 ? (
          <div className="flex w-full flex-wrap justify-end gap-2">
            {chosen.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                className="h-auto min-h-11 whitespace-normal"
                disabled={pending}
                onClick={() => setConfirming(true)}
                data-testid="ai-point-reset"
              >
                {t('group.reset', { count: chosen.length })}
              </Button>
            ) : null}
            <Button
              type="button"
              className="min-h-11"
              disabled={pending || changed.length === 0 || incomplete}
              onClick={save}
              data-testid="ai-point-save"
            >
              {t('save')}
            </Button>
          </div>
        ) : null}
        {confirming ? (
          <GroupResetDialog
            points={list(chosen.map((u) => t(`points.${u.point}`)))}
            onConfirm={reset}
            onClose={() => setConfirming(false)}
          />
        ) : null}
      </CardContent>
    </Card>
  )
}

function GroupResetDialog({
  points,
  onConfirm,
  onClose,
}: {
  points: string
  onConfirm: () => void
  onClose: () => void
}) {
  const t = useTranslations('confirmations.aiPointReset')
  return (
    <ConfirmDialog
      title={t('title')}
      description={t('text', { point: points })}
      confirmLabel={t('yes')}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}
