'use client'
// Apresentação da IA (2.13): o texto que sai antes da 1.ª resposta a cada contato. É da clínica
// (vale para todos os agentes) e grava na hora, por set_disclosure_text, com versão nova.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FieldDescription } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { setDisclosureText } from '@/lib/ai/agents/actions'
import { useAgentError } from '../use-agent-error'
import { FieldTitle, fieldId } from './parts'

export function DisclosureCard({ text, canEdit }: { text: string; canEdit: boolean }) {
  const t = useTranslations('agents.full.safety')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [value, setValue] = useState(text)
  const [saved, setSaved] = useState(text)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // A página relê o texto depois de gravar; se outra pessoa o mudou, a tela acompanha.
  if (saved !== text && value === saved) {
    setSaved(text)
    setValue(text)
  }

  const save = () => {
    setError(null)
    startTransition(async () => {
      const result = await setDisclosureText(clinic, value)
      if (!result.ok) return setError(message(result.error))
      setSaved(value.trim())
      setValue(value.trim())
      startTransition(() => router.refresh())
    })
  }

  return (
    <Card className="gap-4 p-5">
      <h3 className="text-lg font-bold text-ink">{t('disclosure')}</h3>
      <Field>
        <FieldTitle
          htmlFor={fieldId('disclosure')}
          label={t('disclosureText')}
          help={t('disclosureHelp')}
        />
        <Textarea
          id={fieldId('disclosure')}
          value={value}
          rows={3}
          maxLength={500}
          disabled={!canEdit || pending}
          onChange={(e) => setValue(e.target.value)}
        />
        <FieldDescription>{t('disclosureHint')}</FieldDescription>
      </Field>
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {canEdit ? (
        <div className="flex justify-end">
          <Button
            type="button"
            disabled={pending || value.trim() === saved || value.trim() === ''}
            onClick={save}
          >
            {t('disclosureSave')}
          </Button>
        </div>
      ) : null}
    </Card>
  )
}
