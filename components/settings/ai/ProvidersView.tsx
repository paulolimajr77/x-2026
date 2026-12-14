'use client'
// Provedores de IA da clínica: IA incluída, modelo padrão e os grupos de usos.
import { MapPinIcon, SparklesIcon, TriangleAlertIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { centsToInput } from '@/lib/money'
import {
  resetAiPointModel,
  setAiDefaultModel,
  setAiOwnKeysFirst,
  setAiPointModel,
} from '@/lib/ai/actions'
import type { AiActionResult, AiProvider } from '@/lib/ai/catalog'
import { AI_CURRENCY_SYMBOL } from '@/lib/ai/currency'
import { AI_POINTS, AI_ROLES, POINTS } from '@/lib/ai/points'
import { AiFallbackNotice, AiTestReply, AiUsageSummary, type AiUsage } from './AiUsageCard'
import { ModelPicker } from './ModelPicker'
import { UseGroup } from './UseGroup'
import { countryOf, followsDefault, type Choice, type CredentialOption, type UseView } from './view'

export type IncludedView = {
  provider: AiProvider | null
  model: string | null
  allowanceCents: number | null
  /** Falso: o modelo escolhido está sem preço, e a IA incluída não responde. */
  priced?: boolean
}

function Destination({ provider }: { provider: AiProvider }) {
  const t = useTranslations('aiSettings')
  const locale = useLocale()
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground">
      <MapPinIcon aria-hidden="true" className="size-4 flex-none" />
      {t('destination', {
        country: countryOf(provider, locale) ?? t('countryUndeclared'),
        provider: t(`providers.${provider}`),
      })}
    </p>
  )
}

function IncludedCard({
  included,
  inUse,
  ownKeysFirst,
  usage,
  testable,
}: {
  included: IncludedView
  inUse: boolean
  ownKeysFirst: boolean
  usage: AiUsage | null
  testable: boolean
}) {
  const t = useTranslations('aiSettings')
  const { provider, model, allowanceCents, priced = true } = included
  return (
    <Card className="min-w-0 border-ai" data-testid="ai-included-card">
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[1.1em] font-semibold">
            <span className="flex size-9 items-center justify-center rounded-lg bg-ai-soft text-ai-ink">
              <SparklesIcon aria-hidden="true" className="size-4" />
            </span>
            {t('included.title')}
          </h2>
          {inUse && priced ? <Badge variant="ai">{t('included.inUse')}</Badge> : null}
        </div>
        {provider && model ? (
          <>
            <p className="text-xs text-muted-foreground">{t('included.hint')}</p>
            <dl className="grid grid-cols-[8.5em_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">{t('pointProvider')}</dt>
              <dd className="font-bold">{t(`providers.${provider}`)}</dd>
              <dt className="text-muted-foreground">{t('pointModel')}</dt>
              <dd className="font-bold break-all">{model}</dd>
              <dt className="text-muted-foreground">{t('included.allowance')}</dt>
              <dd className="text-2xl font-bold">
                {allowanceCents === null
                  ? '—'
                  : `${AI_CURRENCY_SYMBOL} ${centsToInput(allowanceCents)}`}
              </dd>
            </dl>
            <Destination provider={provider} />
            {priced ? null : <Alert variant="warn">{t('included.unavailable')}</Alert>}
            {ownKeysFirst ? null : <Alert variant="ai">{t('included.afterQuota')}</Alert>}
          </>
        ) : (
          <p className="text-muted-foreground">{t('included.none')}</p>
        )}
        {usage ? <AiUsageSummary usage={usage} /> : null}
        {testable ? <AiTestReply /> : null}
      </CardContent>
    </Card>
  )
}

export function DefaultForm({
  saved,
  credentials,
  save: write,
  included,
}: {
  saved: Choice | null
  credentials: CredentialOption[]
  save: (fd: FormData) => Promise<AiActionResult>
  /** É o padrão da IA incluída (/admin): muda o texto de quem remove e de quem não tem chave. */
  included?: boolean
}) {
  const t = useTranslations('aiSettings')
  const tConfirm = useTranslations(
    included ? 'confirmations.aiIncludedDefaultRemove' : 'confirmations.aiOrgDefaultRemove',
  )
  const [draft, setDraft] = useState<Choice>(saved ?? { credentialId: '', model: '' })
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()
  const options = credentials.filter((c) => c.enabled || c.id === saved?.credentialId)
  const credential = options.find((c) => c.id === draft.credentialId)
  const removing = Boolean(saved) && draft.credentialId === ''
  const dirty =
    draft.credentialId !== (saved?.credentialId ?? '') || draft.model !== (saved?.model ?? '')

  const save = () => {
    setConfirming(false)
    setError(null)
    startTransition(async () => {
      const fd = new FormData()
      fd.set('credentialId', draft.credentialId)
      fd.set('model', draft.model)
      const result = await write(fd)
      if (!result.ok) setError(result.error ?? 'generic')
    })
  }

  return (
    <>
      <div className="grid gap-2 tab:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5 font-semibold">
          {t('default.key')}
          <NativeSelect
            className="w-full font-normal"
            data-testid="ai-default-key"
            value={draft.credentialId}
            onChange={(e) => setDraft({ credentialId: e.target.value, model: '' })}
          >
            <NativeSelectOption value="" disabled={!saved}>
              {saved ? t('default.none') : t('picker.chooseKey')}
            </NativeSelectOption>
            {options.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <div className="flex min-w-0 flex-col gap-1.5 font-semibold">
          {t('pointModel')}
          <div className="font-normal">
            <ModelPicker
              label={t('default.title')}
              testId="ai-default-model"
              credential={credential}
              value={draft.model}
              onChange={(model) => setDraft({ ...draft, model })}
            />
          </div>
        </div>
      </div>
      {credentials.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t(included ? 'default.noKeysIncluded' : 'default.noKeys')}
        </p>
      ) : null}
      {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {credential ? <Destination provider={credential.provider} /> : <span />}
        <Button
          type="button"
          className="min-h-11"
          disabled={pending || !dirty || (!removing && !draft.model)}
          onClick={() => (removing ? setConfirming(true) : save())}
          data-testid="ai-default-save"
        >
          {t('default.save')}
        </Button>
      </div>
      {confirming ? (
        <ConfirmDialog
          title={tConfirm('title')}
          description={tConfirm('text')}
          confirmLabel={tConfirm('yes')}
          onConfirm={save}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </>
  )
}

export function ProvidersView({
  uses,
  credentials,
  included,
  orgDefault,
  ownKeysFirst,
  canEdit,
  isAdmin,
  usage,
}: {
  uses: UseView[]
  credentials: CredentialOption[]
  included: IncludedView
  orgDefault: Choice | null
  ownKeysFirst: boolean
  canEdit: boolean
  isAdmin: boolean
  /** Nulo para quem não pode ver o consumo. */
  usage: AiUsage | null
}) {
  const t = useTranslations('aiSettings')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const followers = uses.filter((u) =>
    followsDefault(u.point, u.moduleOn, Boolean(u.own?.fromPoint)),
  ).length
  const specialists = uses.filter((u) => u.moduleOn && POINTS[u.point].specialist)
  const missing = specialists.filter((u) => !u.own)
  const defaultCredential = credentials.find((c) => c.id === orgDefault?.credentialId)

  const toggle = (value: boolean) => {
    setError(null)
    startTransition(async () => {
      const result = await setAiOwnKeysFirst(clinic, value)
      if (!result.ok) setError(result.error ?? 'generic')
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {usage ? <AiFallbackNotice usage={usage} /> : null}
      <div className="grid items-start gap-4 desk:grid-cols-2">
        <IncludedCard
          included={included}
          inUse={uses.some((u) => u.now?.source === 'included')}
          ownKeysFirst={ownKeysFirst}
          usage={usage}
          testable={isAdmin}
        />
        <Card className="min-w-0" data-testid="ai-default-card">
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[1.1em] font-semibold">{t('default.title')}</h2>
              <Badge variant="neutral">{t('default.fromOwnKeys')}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('default.scope', { count: followers, total: AI_POINTS.length })}
            </p>
            {canEdit ? (
              <DefaultForm
                key={`${orgDefault?.credentialId}:${orgDefault?.model}`}
                saved={orgDefault}
                credentials={credentials}
                save={(fd) => setAiDefaultModel(clinic, null, fd)}
              />
            ) : (
              <p className="break-all">
                {defaultCredential
                  ? `${defaultCredential.label} · ${orgDefault?.model}`
                  : t('default.none')}
              </p>
            )}
            {isAdmin ? (
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <div className="min-w-0">
                  <strong id="ai-own-first">{t('ownFirst.title')}</strong>
                  <p className="text-xs text-muted-foreground">{t('ownFirst.hint')}</p>
                </div>
                <Switch
                  aria-labelledby="ai-own-first"
                  checked={ownKeysFirst}
                  disabled={pending}
                  onCheckedChange={toggle}
                  data-testid="ai-own-first"
                />
              </div>
            ) : null}
            {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
          </CardContent>
        </Card>
      </div>

      {specialists.length > 0 ? (
        <Alert variant="warn" data-testid="ai-specialists">
          <TriangleAlertIcon aria-hidden="true" />
          <span>
            <strong>{t('specialists.title', { count: specialists.length })}</strong> (
            {new Intl.ListFormat(locale).format(specialists.map((u) => t(`points.${u.point}`)))}
            ). {missing.length > 0 ? t('specialists.missing', { count: missing.length }) : null}
          </span>
        </Alert>
      ) : null}

      <div className="grid gap-4 tab:grid-cols-2">
        {AI_ROLES.map((role) => {
          const group = uses.filter((u) => POINTS[u.point].role === role)
          return (
            <UseGroup
              key={role}
              role={role}
              uses={group}
              credentials={credentials}
              canEdit={canEdit}
              actions={{
                setPoint: (fd) => setAiPointModel(clinic, null, fd),
                resetPoint: (point) => resetAiPointModel(clinic, point),
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
