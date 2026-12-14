'use client'
// Ações de uma linha: pausar/retomar (confirma) e o menu "…" (renomear, duplicar, arquivar).
import { Power } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { RowMenu } from '@/components/layout/RowMenu'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  archiveAgent,
  duplicateAgent,
  renameAgent,
  setAgentPaused,
  type AgentActionResult,
} from '@/lib/ai/agents/actions'
import type { AgentListItem } from '@/lib/ai/agents/read'
import { useAgentError } from './use-agent-error'

export function AgentRowActions({ agent }: { agent: AgentListItem }) {
  const t = useTranslations('agents')
  const clinic = useRenderedClinic()
  const message = useAgentError()
  const [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState<'rename' | 'toggle' | 'archive' | null>(null)
  const [name, setName] = useState(agent.name)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const menuLabel = t('menu.label', { name: agent.name })
  const toggle = agent.paused ? 'resume' : 'pause'

  const open = (next: typeof dialog) => {
    setError(null)
    setName(agent.name)
    setDialog(next)
  }
  const run = (call: () => Promise<AgentActionResult>) => {
    setError(null)
    startTransition(async () => {
      const result = await call()
      if (result.ok) setDialog(null)
      else setError(message(result.error))
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" onClick={() => open('toggle')} disabled={pending}>
        <Power aria-hidden="true" />
        {t(`${toggle}.button`)}
      </Button>
      <RowMenu label={menuLabel} testId="agent-menu" open={menu} onOpenChange={setMenu}>
        <DropdownMenuItem onSelect={() => open('rename')}>{t('menu.rename')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run(() => duplicateAgent(clinic, agent.id))}>
          {t('menu.duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => open('archive')}>{t('menu.archive')}</DropdownMenuItem>
      </RowMenu>
      {error && !dialog ? <Alert variant="danger">{error}</Alert> : null}

      {dialog === 'toggle' ? (
        <ConfirmDialog
          title={t(`${toggle}.title`, { name: agent.name })}
          description={t(`${toggle}.text`)}
          confirmLabel={t(`${toggle}.button`)}
          onConfirm={() => run(() => setAgentPaused(clinic, agent.id, !agent.paused))}
          onClose={() => setDialog(null)}
          pending={pending}
          error={error}
        />
      ) : null}
      {dialog === 'archive' ? (
        <ConfirmDialog
          title={t('archive.title', { name: agent.name })}
          description={t('archive.text')}
          confirmLabel={t('menu.archive')}
          onConfirm={() => run(() => archiveAgent(clinic, agent.id))}
          onClose={() => setDialog(null)}
          pending={pending}
          error={error}
          returnFocusLabel={menuLabel}
        />
      ) : null}
      {dialog === 'rename' ? (
        <CenterDialog
          title={t('menu.rename')}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button type="button" variant="outline" onClick={() => setDialog(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" form={`rename-${agent.id}`} disabled={pending}>
                {t('save')}
              </Button>
            </>
          }
        >
          <form
            id={`rename-${agent.id}`}
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              run(() => renameAgent(clinic, agent.id, name))
            }}
          >
            <Field>
              <FieldLabel htmlFor={`name-${agent.id}`}>{t('name')}</FieldLabel>
              <Input
                id={`name-${agent.id}`}
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            {error ? <Alert variant="danger">{error}</Alert> : null}
          </form>
        </CenterDialog>
      ) : null}
    </div>
  )
}
