'use client'
// Bloco opcional "IA incluída" do painel "Nova clínica". Os campos vão junto no formulário; a
// chave só é gravada depois de a clínica existir (createClinic). "Testar" não grava nada.
import { CheckIcon, RefreshCwIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { testUnsavedAiKey } from '@/lib/admin/ai-actions'
import { AI_PROVIDERS, type AiProvider } from '@/lib/ai/catalog'

type Tested = { models: string[] } | { error: string } | null

export function NewClinicAiKey() {
  const t = useTranslations('admin.form')
  const tAi = useTranslations('aiSettings')
  const [provider, setProvider] = useState<AiProvider>('openai')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [tested, setTested] = useState<Tested>(null)
  const [pending, startTransition] = useTransition()
  const models = tested && 'models' in tested ? tested.models : []

  const test = () =>
    startTransition(async () => {
      const answer = await testUnsavedAiKey({ provider, apiKey, baseUrl })
      setTested(
        'models' in answer ? { models: answer.models } : { error: answer.error ?? 'generic' },
      )
    })

  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4" data-testid="new-clinic-ai-key">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t('aiKeyTitle')}</h3>
        <span className="text-xs text-muted-foreground">{t('aiKeyOptional')}</span>
      </div>
      <p className="text-xs text-muted-foreground">{t('aiKeyHint')}</p>
      <Field>
        <FieldLabel htmlFor="new-ai-provider">{tAi('pointProvider')}</FieldLabel>
        <NativeSelect
          id="new-ai-provider"
          name="aiKeyProvider"
          className="w-full"
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value as AiProvider)
            setTested(null)
          }}
        >
          {AI_PROVIDERS.map((p) => (
            <NativeSelectOption key={p} value={p}>
              {tAi(`providers.${p}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="new-ai-label">{t('aiKeyName')}</FieldLabel>
        <Input id="new-ai-label" name="aiKeyLabel" maxLength={60} />
      </Field>
      {provider === 'custom' ? (
        <Field>
          <FieldLabel htmlFor="new-ai-url">{tAi('baseUrl')}</FieldLabel>
          <Input
            id="new-ai-url"
            type="url"
            name="aiKeyBaseUrl"
            placeholder="https://"
            value={baseUrl}
            onChange={(e) => {
              setBaseUrl(e.target.value)
              setTested(null)
            }}
          />
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor="new-ai-secret">{tAi('apiKey')}</FieldLabel>
        <Input
          id="new-ai-secret"
          type="password"
          name="aiKeySecret"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value)
            setTested(null)
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={pending || !apiKey}
          onClick={test}
          data-testid="new-clinic-ai-test"
        >
          <RefreshCwIcon aria-hidden="true" />
          {tAi('test')}
        </Button>
        {models.length > 0 ? (
          <Badge variant="ok" role="status">
            <CheckIcon aria-hidden="true" />
            {t('aiKeyValidated', { count: models.length })}
          </Badge>
        ) : null}
      </div>
      {tested && 'error' in tested ? (
        <Alert variant="danger">{tAi(`errors.${tested.error}` as never)}</Alert>
      ) : null}
      <Field>
        <FieldLabel htmlFor="new-ai-model">{t('aiKeyModel')}</FieldLabel>
        <NativeSelect
          // A lista nova começa sem escolha.
          key={models.join()}
          id="new-ai-model"
          name="aiKeyModel"
          className="w-full"
          disabled={models.length === 0}
          defaultValue=""
        >
          <NativeSelectOption value="">{tAi('picker.choose')}</NativeSelectOption>
          {models.map((model) => (
            <NativeSelectOption key={model} value={model}>
              {model}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FieldDescription>{t('aiKeyModelHint')}</FieldDescription>
      </Field>
    </div>
  )
}
