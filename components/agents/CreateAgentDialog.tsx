'use client'
// "Criar agente" (B7Novo): nome e um modelo pronto por propósito.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { createAgent } from '@/lib/ai/agents/actions'
import { AGENT_PURPOSES, type AgentPurpose } from '@/lib/ai/agents/tools'
import { useAgentError } from './use-agent-error'

const FORM = 'create-agent'

export function CreateAgentDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('agents')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState<AgentPurpose>('reception')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    startTransition(async () => {
      const result = await createAgent(clinic, { name, purpose })
      if (result.ok) router.push(`/ia/agentes/${result.id}`)
      else setError(message(result.error))
    })
  }

  return (
    <CenterDialog
      title={t('create.open')}
      onClose={onClose}
      header={<p className="mt-1 text-xs text-muted-foreground">{t('create.hint')}</p>}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={FORM} disabled={pending}>
            {t('create.submit')}
          </Button>
        </>
      }
    >
      <form id={FORM} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor={`${FORM}-name`}>{t('name')}</FieldLabel>
          <Input
            id={`${FORM}-name`}
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <RadioGroup
          className="tab:grid-cols-2"
          aria-label={t('create.model')}
          value={purpose}
          onValueChange={(value) => setPurpose(value as AgentPurpose)}
        >
          {AGENT_PURPOSES.map((key) => (
            <FieldLabel key={key} htmlFor={`${FORM}-${key}`}>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldTitle>{t(`purpose.${key}`)}</FieldTitle>
                  <FieldDescription>{t(`purposeHint.${key}`)}</FieldDescription>
                </FieldContent>
                <RadioGroupItem id={`${FORM}-${key}`} value={key} className="sr-only" />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
        {error ? <Alert variant="danger">{error}</Alert> : null}
      </form>
    </CenterDialog>
  )
}
