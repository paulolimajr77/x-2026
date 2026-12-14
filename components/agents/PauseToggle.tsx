'use client'
// Pausar/Retomar o agente (lista e cabeçalho), sempre com confirmação antes de gravar.
import { Power } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { setAgentPaused } from '@/lib/ai/agents/actions'
import { useAgentError } from './use-agent-error'

export function PauseToggle({
  agent,
  className,
}: {
  agent: { id: string; name: string; paused: boolean }
  className?: string
}) {
  const t = useTranslations('agents')
  const clinic = useRenderedClinic()
  const message = useAgentError()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const toggle = agent.paused ? 'resume' : 'pause'

  const confirm = () => {
    setError(null)
    startTransition(async () => {
      const result = await setAgentPaused(clinic, agent.id, !agent.paused)
      if (result.ok) setOpen(false)
      else setError(message(result.error))
    })
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className={className}
        disabled={pending}
        onClick={() => {
          setError(null)
          setOpen(true)
        }}
      >
        <Power aria-hidden="true" />
        {t(`${toggle}.button`)}
      </Button>
      {open ? (
        <ConfirmDialog
          title={t(`${toggle}.title`, { name: agent.name })}
          description={t(`${toggle}.text`)}
          confirmLabel={t(`${toggle}.button`)}
          onConfirm={confirm}
          onClose={() => setOpen(false)}
          pending={pending}
          error={error}
        />
      ) : null}
    </>
  )
}
