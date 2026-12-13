'use client'
// Chaves de acesso da clínica: a lista por provedor e o painel "Adicionar credencial".
import { CheckIcon, KeyRoundIcon, MapPinIcon, PlusIcon, TriangleAlertIcon } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useActionState, useEffect, useRef, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { PageHeader } from '@/components/layout/PageHeader'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  deleteAiCredential,
  saveAiCredential,
  setAiCredentialEnabled,
  testAiCredential,
} from '@/lib/ai/actions'
import { AI_PROVIDERS, type AiActionResult, type AiProvider } from '@/lib/ai/catalog'
import type { AiPoint } from '@/lib/ai/points'
import { countryOf } from './view'

export type KeyView = {
  id: string
  label: string
  provider: AiProvider
  last4: string
  enabled: boolean
  validated: boolean
  error: 'invalid_key' | 'unreachable' | 'blocked' | null
  /** null = a lista nunca foi lida. */
  models: number | null
  /** Onde a chave está escolhida: 'default' e ids de uso. */
  uses: string[]
  /** Quantos usos ela atende (o padrão conta os que o seguem). */
  usedBy: number
}

type Outcome = { error?: string; uses?: string[]; tested?: boolean }

function useUseNames(followers: number) {
  const t = useTranslations('aiSettings')
  const locale = useLocale()
  return (uses: string[]) =>
    new Intl.ListFormat(locale).format(
      uses.map((use) =>
        use === 'default'
          ? t('keysPage.defaultUse', { count: followers })
          : t(`points.${use as AiPoint}`),
      ),
    )
}

function KeyCard({
  item,
  followers,
  outcome,
  setOutcome,
}: {
  item: KeyView
  followers: number
  outcome: Outcome | undefined
  setOutcome: (outcome: Outcome) => void
}) {
  const t = useTranslations('aiSettings')
  const tc = useTranslations('confirmations')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const names = useUseNames(followers)
  const [confirming, setConfirming] = useState<'aiCredentialOff' | 'aiCredentialDelete' | null>(
    null,
  )
  const [pending, startTransition] = useTransition()

  const run = (call: () => Promise<AiActionResult>, tested = false) => {
    setOutcome({})
    startTransition(async () => {
      const answer = await call()
      setOutcome(answer.ok ? { tested } : { error: answer.error, uses: answer.uses })
    })
  }

  const state = !item.enabled
    ? { variant: 'neutral' as const, text: t('keysPage.state.off') }
    : item.error
      ? { variant: 'danger' as const, text: t(`keysPage.state.${item.error}`) }
      : item.validated
        ? { variant: 'ok' as const, text: t('keysPage.state.ok') }
        : { variant: 'warn' as const, text: t('keysPage.state.untested') }

  return (
    <Card data-testid={`ai-key-${item.label}`} className="min-w-0">
      <CardContent className="flex h-full flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
              <KeyRoundIcon aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0">
              <h3 className="font-semibold break-words">{item.label}</h3>
              <p className="text-xs text-muted-foreground" data-testid="ai-key-last4">
                {`${t(`providers.${item.provider}`)} · ••••${item.last4}`}
              </p>
            </div>
          </div>
          <Badge variant={state.variant} data-testid="ai-key-state">
            {state.variant === 'ok' ? <CheckIcon aria-hidden="true" /> : null}
            {state.text}
          </Badge>
        </div>
        <p className="flex items-start gap-2 text-xs" data-testid="ai-key-country">
          <MapPinIcon aria-hidden="true" className="size-4 flex-none" />
          {t('destination', {
            country: countryOf(item.provider, locale) ?? t('countryUndeclared'),
            provider: t(`providers.${item.provider}`),
          })}
        </p>
        {item.error ? (
          <Alert variant="danger">
            <TriangleAlertIcon aria-hidden="true" />
            <span>{t(`keysPage.problem.${item.error}`)}</span>
          </Alert>
        ) : null}
        <dl className="flex gap-7">
          <div>
            <dt className="text-xs font-bold text-muted-foreground uppercase">
              {t('keysPage.models')}
            </dt>
            <dd className="text-xl font-bold">{item.models ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold text-muted-foreground uppercase">
              {t('keysPage.usedBy')}
            </dt>
            <dd className="text-xl font-bold">{item.usedBy}</dd>
          </div>
        </dl>
        {item.uses.length > 0 ? (
          <p className="border-t pt-2.5 text-xs">
            <strong>{t('keysPage.inUse')}</strong>{' '}
            <span className="text-muted-foreground">{names(item.uses)}.</span>{' '}
            <Link href="/ia/provedores" className="font-bold text-primary-ink underline">
              {t('keysPage.seeProviders')}
            </Link>
          </p>
        ) : null}
        {outcome?.error ? (
          <Alert variant="danger" data-testid="ai-key-error">
            {t(`errors.${outcome.error}` as never)}
            {outcome.uses ? ` ${names(outcome.uses)}.` : null}
          </Alert>
        ) : null}
        {outcome?.tested ? (
          <Alert variant="ok" role="status" data-testid="ai-key-tested">
            {t('tested')}
          </Alert>
        ) : null}
        <div className="mt-auto flex flex-wrap justify-end gap-2 *:min-h-11 max-tab:*:flex-1">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => run(() => testAiCredential(clinic, item.id), true)}
            data-testid="ai-key-test"
          >
            {t('test')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            // só desativar pede confirmação (ativar de volta não tira nada)
            onClick={() =>
              item.enabled
                ? setConfirming('aiCredentialOff')
                : run(() => setAiCredentialEnabled(clinic, item.id, true))
            }
            data-testid="ai-key-toggle"
          >
            {t(item.enabled ? 'turnOff' : 'turnOn')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || item.uses.length > 0}
            onClick={() => setConfirming('aiCredentialDelete')}
            data-testid="ai-key-delete"
          >
            {t('delete')}
          </Button>
        </div>
        {confirming ? (
          <ConfirmDialog
            title={tc(`${confirming}.title`)}
            description={tc(`${confirming}.text`, { name: item.label })}
            confirmLabel={tc(`${confirming}.yes`)}
            onClose={() => setConfirming(null)}
            onConfirm={() => {
              setConfirming(null)
              run(() =>
                confirming === 'aiCredentialDelete'
                  ? deleteAiCredential(clinic, item.id)
                  : setAiCredentialEnabled(clinic, item.id, false),
              )
            }}
          />
        ) : null}
      </CardContent>
    </Card>
  )
}

function AddPanel({
  onClose,
  onSaving,
}: {
  onClose: () => void
  /** Antes de gravar: o nome (único na clínica) diz qual chave testar depois. */
  onSaving: (label: string | null) => void
}) {
  const t = useTranslations('aiSettings')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const [provider, setProvider] = useState<AiProvider>('openai')
  const [error, setError] = useState<string | null>(null)
  const [, dispatch, pending] = useActionState(async (_: null, fd: FormData) => {
    setError(null)
    onSaving(String(fd.get('label') ?? '').trim())
    const answer = await saveAiCredential(clinic, null, fd)
    if (answer.ok) onClose()
    else {
      onSaving(null)
      setError(answer.error ?? 'generic')
    }
    return null
  }, null)

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('keysPage.add')}
      subtitle={t('keysPage.addHint')}
      actionLabel={t('keysPage.saveAndTest')}
      actionFormId="ai-key-form"
      actionDisabled={pending}
    >
      <form
        id="ai-key-form"
        action={dispatch}
        onSubmit={keepValues(dispatch)}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ai-key-provider">{t('pointProvider')}</Label>
          <NativeSelect
            id="ai-key-provider"
            name="provider"
            className="w-full"
            value={provider}
            onChange={(e) => setProvider(e.target.value as AiProvider)}
            data-testid="ai-key-provider"
          >
            {AI_PROVIDERS.map((p) => (
              <NativeSelectOption key={p} value={p}>
                {t(`providers.${p}`)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ai-key-label">{t('keysPage.name')}</Label>
          <Input id="ai-key-label" name="label" maxLength={60} data-testid="ai-key-label" />
          <p className="text-xs text-muted-foreground">{t('keysPage.nameHint')}</p>
        </div>
        {provider === 'custom' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ai-key-url">{t('baseUrl')}</Label>
            <Input
              id="ai-key-url"
              type="url"
              name="baseUrl"
              placeholder="https://"
              data-testid="ai-key-base-url"
            />
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ai-key-secret">{t('apiKey')}</Label>
          <Input
            id="ai-key-secret"
            type="password"
            name="apiKey"
            autoComplete="off"
            placeholder={t('apiKeyPlaceholder')}
            data-testid="ai-key-input"
          />
        </div>
        <Alert variant="ai">
          <MapPinIcon aria-hidden="true" />
          <span>
            {t('destination', {
              country: countryOf(provider, locale) ?? t('countryUndeclared'),
              provider: t(`providers.${provider}`),
            })}
          </span>
        </Alert>
        <label className="flex min-h-11 items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="terms"
            className="mt-0.5 size-5 flex-none accent-primary"
            data-testid="ai-key-terms"
          />
          <span>{t('terms')}</span>
        </label>
        <p className="text-xs text-muted-foreground">{t('keysPage.saveHint')}</p>
        {error ? (
          <Alert variant="danger" data-testid="ai-key-error">
            {t(`errors.${error}` as never)}
          </Alert>
        ) : null}
      </form>
    </SidePanel>
  )
}

export function KeysView({ keys, followers }: { keys: KeyView[]; followers: number }) {
  const t = useTranslations('aiSettings')
  const clinic = useRenderedClinic()
  const [adding, setAdding] = useState(false)
  const [outcomes, setOutcomes] = useState<Partial<Record<string, Outcome>>>({})
  const [, startTransition] = useTransition()
  const toTest = useRef<string | null>(null)
  const setOutcome = (id: string, outcome: Outcome) =>
    setOutcomes((all) => ({ ...all, [id]: outcome }))

  // "Guardar e testar": a ação de gravar não devolve o id; ele chega com a lista atualizada.
  useEffect(() => {
    const saved = keys.find((k) => k.label === toTest.current)
    if (!saved) return
    toTest.current = null
    startTransition(async () => {
      const answer = await testAiCredential(clinic, saved.id)
      setOutcomes((all) => ({
        ...all,
        [saved.id]: answer.ok ? { tested: true } : { error: answer.error },
      }))
    })
  }, [keys, clinic])

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('keysPage.title')}
        subtitle={t('keysPage.subtitle')}
        actions={
          <Button type="button" onClick={() => setAdding(true)} data-testid="ai-key-add">
            <PlusIcon aria-hidden="true" />
            {t('keysPage.add')}
          </Button>
        }
      />
      <div className="flex flex-col gap-4" data-testid="ai-keys-card">
        {keys.length === 0 ? <p className="text-muted-foreground">{t('keysPage.empty')}</p> : null}
        {AI_PROVIDERS.filter((p) => keys.some((k) => k.provider === p)).map((provider) => (
          <section key={provider} className="flex flex-col gap-3">
            <h2 className="font-semibold text-muted-foreground">{t(`providers.${provider}`)}</h2>
            <div className="grid gap-4 tab:grid-cols-2">
              {keys
                .filter((k) => k.provider === provider)
                .map((item) => (
                  <KeyCard
                    key={item.id}
                    item={item}
                    followers={followers}
                    outcome={outcomes[item.id]}
                    setOutcome={(outcome) => setOutcome(item.id, outcome)}
                  />
                ))}
            </div>
          </section>
        ))}
      </div>
      {adding ? (
        <AddPanel
          onClose={() => setAdding(false)}
          onSaving={(label) => {
            toTest.current = label
          }}
        />
      ) : null}
    </>
  )
}
