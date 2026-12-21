'use client'
// Agente gravado como "Assistido": o rascunho para a equipe aprovar ainda não existe, então o
// turno não roda e o paciente fica sem resposta. A faixa avisa e deixa voltar ao automático.
import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { setAgentMode } from '@/lib/ai/agents/actions'
import { useAgentError } from './use-agent-error'

export function AssistedBanner({ agentId, canEdit }: { agentId: string; canEdit: boolean }) {
  const t = useTranslations('agents')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const back = () => {
    setError(null)
    startTransition(async () => {
      const result = await setAgentMode(clinic, agentId, 'automatic')
      if (!result.ok) return setError(message(result.error))
      setAsking(false)
      router.refresh()
    })
  }

  return (
    <Alert variant="warn" className="mb-4">
      <TriangleAlert aria-hidden="true" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          <strong>{t('page.assistedBanner')}</strong> {t('page.assistedBannerText')}
        </p>
        {canEdit ? (
          <Button type="button" variant="outline" onClick={() => setAsking(true)}>
            {t('page.backToAutomatic')}
          </Button>
        ) : null}
      </div>
      {asking ? (
        <ConfirmDialog
          title={t('page.modeTitle', { mode: t('mode.automatic') })}
          description={t('page.modeText.automatic')}
          confirmLabel={t('mode.automatic')}
          onConfirm={back}
          onClose={() => setAsking(false)}
          pending={pending}
          error={error}
        />
      ) : null}
    </Alert>
  )
}
