'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  deleteAiCredential,
  resetAiPointModel,
  saveAiCredential,
  setAiCredentialEnabled,
  setAiPointModel,
  testAiCredential,
} from '@/lib/ai/actions'
import { AI_PROVIDERS, providerServes, type AiPoint, type AiProvider } from '@/lib/ai/catalog'
import { PointForm } from './PointForm'
import { ProviderKey, type SavedKey } from './ProviderKey'

export type PointView = {
  point: AiPoint
  ownProvider: string
  ownModel: string
  platformReady: boolean
  ownProviders: AiProvider[]
}

function PointRow({ view, canEdit }: { view: PointView; canEdit: boolean }) {
  const t = useTranslations('aiSettings')
  const tConfirm = useTranslations('confirmations.aiPointReset')
  const clinic = useRenderedClinic()
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()
  const { point, ownProvider, ownModel } = view
  const providers = view.ownProviders.filter((p) => providerServes(point, p))

  const reset = () => {
    setConfirming(false)
    setError(null)
    startTransition(async () => {
      const result = await resetAiPointModel(clinic, point)
      if (!result.ok) setError(result.error ?? 'generic')
    })
  }

  return (
    <li data-testid={`ai-point-${point}`} className="flex flex-col gap-2.5 border-t py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t(`points.${point}`)}</h3>
        {ownProvider ? (
          <Badge variant="ai">{t('usingOwn')}</Badge>
        ) : view.platformReady ? (
          <Badge variant="ai" data-testid="ai-point-platform-ready">
            {t('usingPlatform')}
          </Badge>
        ) : (
          <Badge variant="warn" data-testid="ai-point-not-configured">
            {t('notConfigured')}
          </Badge>
        )}
      </div>
      {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
      {canEdit && providers.length > 0 ? (
        <PointForm
          prefix="ai-point"
          point={point}
          providers={providers}
          provider={ownProvider}
          model={ownModel}
          save={setAiPointModel.bind(null, clinic)}
        >
          {ownProvider ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirming(true)}
              data-testid="ai-point-reset"
            >
              {t('reset')}
            </Button>
          ) : null}
        </PointForm>
      ) : ownProvider ? (
        <p className="text-sm break-words text-muted-foreground">
          {`${t(`providers.${ownProvider as AiProvider}`)} · ${ownModel}`}
        </p>
      ) : canEdit ? (
        <p className="text-sm text-muted-foreground">{t('noOwnKey')}</p>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title={tConfirm('title')}
          description={tConfirm('text', { point: t(`points.${point}`) })}
          confirmLabel={tConfirm('yes')}
          onConfirm={reset}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </li>
  )
}

export function AiSettingsView({
  keys,
  points,
  canEdit,
}: {
  /** null = a pessoa não é Administrador(a): o cartão de chaves não aparece. */
  keys: Partial<Record<string, SavedKey>> | null
  points: readonly PointView[]
  canEdit: boolean
}) {
  const t = useTranslations('aiSettings')
  const clinic = useRenderedClinic()

  return (
    <div className="flex flex-col gap-4">
      {keys ? (
        <Card className="min-w-0" data-testid="ai-keys-card">
          <CardContent className="flex flex-col gap-3">
            <h2 className="text-[1.1em] font-semibold">{t('keysTitle')}</h2>
            <p className="text-muted-foreground">{t('keysHint')}</p>
            <div className="grid items-start gap-3 desk:grid-cols-2">
              {AI_PROVIDERS.map((p) => (
                <ProviderKey
                  key={p}
                  provider={p}
                  saved={keys[p] ?? null}
                  askTerms
                  testedText={t('tested')}
                  save={saveAiCredential.bind(null, clinic)}
                  test={() => testAiCredential(clinic, p)}
                  toggle={(enabled) => setAiCredentialEnabled(clinic, p, enabled)}
                  remove={() => deleteAiCredential(clinic, p)}
                />
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
      <Card className="min-w-0" data-testid="ai-points-card">
        <CardContent className="flex flex-col gap-2">
          <h2 className="text-[1.1em] font-semibold">{t('pointsTitle')}</h2>
          <p className="text-muted-foreground">{t('pointsHint')}</p>
          <ul>
            {points.map((view) => (
              <PointRow key={view.point} view={view} canEdit={canEdit} />
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
