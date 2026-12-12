'use client'
import { useTranslations } from 'next-intl'
import { PageHeader } from '@/components/layout/PageHeader'
import { PointForm } from '@/components/settings/ai/PointForm'
import { ProviderKey, type SavedKey } from '@/components/settings/ai/ProviderKey'
import { Alert } from '@/components/ui/alert'
import { Card, CardContent } from '@/components/ui/card'
import { AI_POINTS, AI_PROVIDERS, providerServes } from '@/lib/ai/catalog'
import {
  deletePlatformAiCredential,
  savePlatformAiCredential,
  savePlatformAiDefault,
  testPlatformAiCredential,
} from '@/lib/admin/ai-actions'

export function AiSettingsForm({
  keys,
  defaults,
  openaiFromEnv,
}: {
  keys: Partial<Record<string, SavedKey>>
  defaults: Partial<Record<string, { provider: string; model: string }>>
  openaiFromEnv: boolean
}) {
  const t = useTranslations('adminAi')
  const tAi = useTranslations('aiSettings')
  const tAdmin = useTranslations('admin')

  return (
    <>
      <PageHeader
        breadcrumb={`${tAdmin('platform')} / ${tAdmin('installation')}`}
        title={t('title')}
        subtitle={t('description')}
      />
      <Alert variant="warn" role="note" className="mb-4" data-testid="ai-platform-pt-notice">
        {t('ptNotice')}
      </Alert>
      <div className="flex flex-col gap-4">
        <Card className="min-w-0" data-testid="ai-platform-keys-card">
          <CardContent className="flex flex-col gap-3">
            <h2 className="text-[1.1em] font-semibold">{t('keysTitle')}</h2>
            <div className="grid items-start gap-3 desk:grid-cols-2">
              {AI_PROVIDERS.map((p) => (
                <ProviderKey
                  key={p}
                  provider={p}
                  saved={keys[p] ?? null}
                  testedText={t('tested')}
                  note={
                    p === 'openai' && !keys[p] && openaiFromEnv ? (
                      <p data-testid="ai-key-env-source" className="text-sm font-medium">
                        {t('sourceEnv')}
                      </p>
                    ) : null
                  }
                  save={savePlatformAiCredential}
                  test={() => testPlatformAiCredential(p)}
                  remove={() => deletePlatformAiCredential(p)}
                />
              ))}
            </div>
          </CardContent>
        </Card>
        <Card className="min-w-0" data-testid="ai-platform-defaults-card">
          <CardContent className="flex flex-col gap-2">
            <h2 className="text-[1.1em] font-semibold">{t('defaultsTitle')}</h2>
            <p className="text-muted-foreground">{t('defaultsHint')}</p>
            {AI_POINTS.map((point) => (
              <section
                key={point}
                data-testid={`ai-default-${point}`}
                className="flex flex-col gap-2.5 border-t py-3.5"
              >
                <h3 className="font-semibold">{tAi(`points.${point}`)}</h3>
                <PointForm
                  prefix="ai-default"
                  point={point}
                  providers={AI_PROVIDERS.filter((p) => providerServes(point, p))}
                  provider={defaults[point]?.provider ?? ''}
                  model={defaults[point]?.model ?? ''}
                  noneLabel={t('noDefault')}
                  save={savePlatformAiDefault}
                />
              </section>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
