'use client'
// Cabeçalho do agente: Modo (Automático/Assistido, com confirmação) e Pausar/Retomar.
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { setAgentMode } from '@/lib/ai/agents/actions'
import type { AgentDetail } from '@/lib/ai/agents/read'
import { PauseToggle } from './PauseToggle'
import { SoonTag, Help } from './full/parts'
import { useAgentError } from './use-agent-error'

const MODES = ['automatic', 'assisted'] as const

export function AgentHeaderActions({ agent, canEdit }: { agent: AgentDetail; canEdit: boolean }) {
  const t = useTranslations('agents')
  const clinic = useRenderedClinic()
  const message = useAgentError()
  const [mode, setMode] = useState<(typeof MODES)[number] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const confirm = (next: (typeof MODES)[number]) => {
    setError(null)
    startTransition(async () => {
      const result = await setAgentMode(clinic, agent.id, next)
      if (result.ok) setMode(null)
      else setError(message(result.error))
    })
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <span id="agent-mode" className="text-sm font-bold text-ink">
          {t('page.mode')}
        </span>
        <div role="group" aria-labelledby="agent-mode" className="flex rounded-lg bg-muted p-[3px]">
          {MODES.map((key) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={agent.mode === key ? 'outline' : 'ghost'}
              aria-pressed={agent.mode === key}
              // "Assistido" ainda não funciona (2.11a2): não se escolhe; só se sai dele (banner).
              disabled={!canEdit || pending || key === 'assisted'}
              onClick={() => {
                if (agent.mode === key) return
                setError(null)
                setMode(key)
              }}
            >
              {t(`mode.${key}`)}
              {key === 'assisted' ? <SoonTag /> : null}
            </Button>
          ))}
          <Help label={t('mode.assisted')} text={t('page.modeSoonHelp')} />
        </div>
      </div>
      {canEdit ? <PauseToggle agent={agent} className="max-desk:min-h-11" /> : null}
      {mode ? (
        <ConfirmDialog
          title={t('page.modeTitle', { mode: t(`mode.${mode}`) })}
          description={t(`page.modeText.${mode}`)}
          confirmLabel={t(`mode.${mode}`)}
          onConfirm={() => confirm(mode)}
          onClose={() => setMode(null)}
          pending={pending}
          error={error}
        />
      ) : null}
    </>
  )
}
