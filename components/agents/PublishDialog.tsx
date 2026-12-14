'use client'
// "Publicar a vN?" (B7Publicar): o que foi conferido, o motivo quando não dá e a nota da versão.
// O banco confere tudo de novo ao publicar.
import { Check } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { publishAgent } from '@/lib/ai/agents/actions'
import { bloqueioDePublicacao, type MotivoDeBloqueio } from '@/lib/ai/agents/bloqueio-de-publicacao'
import type { AgentDetail } from '@/lib/ai/agents/read'
import { agentDraftSchema } from '@/lib/ai/agents/validation'
import { draftOf, unsaved, type EditorValues } from './SimpleEditor'
import { useAgentError } from './use-agent-error'

const BLOCKED: Record<MotivoDeBloqueio['codigo'], string> = {
  sem_rascunho: 'nothingToPublish',
  formulario_invalido: 'fixFields',
  alteracoes_nao_salvas: 'saveFirst',
  instalacao_sem_chave_do_provedor: 'credentialMissing',
  sem_chave: 'credentialMissing',
  chave_nao_utilizavel: 'credentialMissing',
  sem_numero: 'channelMissing',
  numero_desconectado: 'channelOffline',
}

export function PublishDialog({
  agent,
  values,
  onClose,
}: {
  agent: AgentDetail
  values: EditorValues
  onClose: () => void
}) {
  const t = useTranslations('agents.publish')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const { draft, published } = agent
  const number = draft?.number ?? Math.max(0, ...agent.versions.map((v) => v.number)) + 1
  const chosen = agent.channels.filter((ch) => values.channelIds.includes(ch.id))
  const live = chosen.filter((ch) => ch.connected)
  const blocked = bloqueioDePublicacao({
    temRascunhoVigente: draft !== null,
    formularioValido: agentDraftSchema.safeParse(draftOf(agent, values)).success,
    alteracoesNaoSalvas: unsaved(agent, values),
    provedor: agent.base?.model?.provider ?? '',
    // shortcut: só o modelo do uso "Responder o paciente" (o editor Simples não escolhe chave);
    // a escolha de chave própria e o estado dela entram com o editor Completo (2.10).
    chave: {
      daInstalacao: true,
      instalacaoTemChaveDoProvedor: agent.keyReady,
      estadoDaCredencialDaOrg: null,
    },
    // O canal do Clinic-AI diz 'connected'; a régua portada espera o WORKING do WAHA.
    numero: { estado: chosen.length === 0 ? null : live.length > 0 ? 'WORKING' : 'disconnected' },
  })

  const confirm = () => {
    if (!draft) return
    setError(null)
    startTransition(async () => {
      const result = await publishAgent(clinic, agent.id, draft.id, note, draft.updatedAt)
      if (!result.ok) return setError(message(result.error))
      onClose()
      router.refresh()
    })
  }

  return (
    <ConfirmDialog
      title={t('title', { number })}
      description={t('text')}
      confirmLabel={t('confirm', { number })}
      confirmDisabled={blocked !== null}
      onConfirm={confirm}
      onClose={onClose}
      pending={pending}
      error={error}
    >
      <ul className="flex flex-col gap-2 text-sm">
        {live.length > 0 ? (
          <Done>{t('channel', { names: live.map((ch) => ch.name).join(', ') })}</Done>
        ) : null}
        {agent.keyReady ? <Done>{t('key')}</Done> : null}
        {draft ? (
          <Done>{published ? t('changes', { number: published.number }) : t('first')}</Done>
        ) : null}
      </ul>
      {blocked ? <Alert variant="danger">{message(BLOCKED[blocked.codigo])}</Alert> : null}
      <Field>
        <FieldLabel htmlFor="publish-note">{t('note')}</FieldLabel>
        <Input
          id="publish-note"
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
    </ConfirmDialog>
  )
}

function Done({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <Check aria-hidden="true" className="size-4 text-ok" />
      {children}
    </li>
  )
}
