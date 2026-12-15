'use client'
// "Guardar rascunho" dos dois editores. A prioridade (do agente, vale na hora) grava antes: se ela
// falhar nada mais é gravado e o que se digitou continua na tela.
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { saveAgentDraft, setAgentPriority } from '@/lib/ai/agents/actions'
import { draftOf, type EditorValues } from '@/lib/ai/agents/form'
import type { AgentDetail } from '@/lib/ai/agents/read'
import { useAgentError } from './use-agent-error'

export function useSaveDraft({
  agent,
  values,
  onSaved,
  onField,
}: {
  agent: AgentDetail
  values: EditorValues
  onSaved: () => void
  /** O campo que a validação recusou (a tela rola até ele). */
  onField: (field: string) => void
}) {
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const save = () => {
    setError(null)
    startTransition(async () => {
      if (values.priority !== agent.priority) {
        const priority = await setAgentPriority(clinic, agent.id, values.priority)
        if (!priority.ok) {
          setError(message(priority.error))
          return onField('priority')
        }
      }
      const result = await saveAgentDraft(
        clinic,
        agent.id,
        agent.draft?.id ?? null,
        draftOf(values),
        agent.draft?.updatedAt ?? null,
      )
      if (!result.ok) {
        setError(message(result.error))
        if (result.field) onField(result.field)
        return
      }
      onSaved()
      // Dentro da transição: os campos só destravam com a página já atualizada.
      startTransition(() => router.refresh())
    })
  }
  return { save, pending, error }
}
