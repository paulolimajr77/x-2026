'use client'
// "O que muda entre a vN e …" (B7Versoes): nome de apresentação, instruções linha a linha e
// canais. Porte simplificado do VersionDiff do DeskcommCRM (só os campos do editor Simples).
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { diffArr, diffLines } from '@/lib/ai/agents/diferencas'
import type { AgentChannel, AgentVersion } from '@/lib/ai/agents/read'

export function VersionDiff({
  from,
  to,
  isDraft,
  channels,
}: {
  from: AgentVersion
  to: AgentVersion
  isDraft: boolean
  channels: AgentChannel[]
}) {
  const t = useTranslations('agents.history')
  const tEditor = useTranslations('agents.editor')
  const nameOf = (id: string) => channels.find((ch) => ch.id === id)?.name ?? '—'
  const lines = diffLines(from.systemPrompt, to.systemPrompt).filter((l) => l.kind !== 'ctx')
  const links = diffArr(from.channelIds, to.channelIds)
  const changes = [
    from.displayName !== to.displayName
      ? {
          label: tEditor('displayName'),
          body: (
            <p className="break-words">
              {from.displayName} → <strong>{to.displayName}</strong>
            </p>
          ),
        }
      : null,
    from.knowledgeScope !== to.knowledgeScope
      ? {
          label: tEditor('useKnowledge'),
          body: (
            <p className="break-words">
              {tEditor(`knowledgeState.${from.knowledgeScope}`)} →{' '}
              <strong>{tEditor(`knowledgeState.${to.knowledgeScope}`)}</strong>
            </p>
          ),
        }
      : null,
    from.knowledgeRequired !== to.knowledgeRequired
      ? {
          label: tEditor('requireKnowledge'),
          body: (
            <p>
              {tEditor(`requiredState.${from.knowledgeRequired ? 'on' : 'off'}`)} →{' '}
              <strong>{tEditor(`requiredState.${to.knowledgeRequired ? 'on' : 'off'}`)}</strong>
            </p>
          ),
        }
      : null,
    lines.length > 0 ? { label: tEditor('instructions'), body: <Lines lines={lines} /> } : null,
    links.added.length + links.removed.length > 0
      ? {
          label: tEditor('channels'),
          body: (
            <Lines
              lines={[
                ...links.removed.map((id) => ({ kind: 'del' as const, text: nameOf(id) })),
                ...links.added.map((id) => ({ kind: 'add' as const, text: nameOf(id) })),
              ]}
            />
          ),
        }
      : null,
  ].filter((change) => change !== null)

  return (
    <Card className="gap-3 p-5">
      <h3 className="text-base font-bold text-ink">
        {isDraft
          ? t('diffDraft', { number: from.number })
          : t('diff', { from: from.number, to: to.number })}
      </h3>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noChanges')}</p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm max-tab:grid-cols-1">
          {changes.map((change) => (
            <div key={change.label} className="contents">
              <dt className="text-muted-foreground">{change.label}</dt>
              <dd className="min-w-0">{change.body}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  )
}

function Lines({ lines }: { lines: { kind: 'add' | 'del' | 'ctx'; text: string }[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {lines.map((line, i) => (
        <li
          key={i}
          className={`rounded-md px-3 py-1.5 break-words whitespace-pre-wrap ${
            line.kind === 'add' ? 'bg-ok-soft' : 'bg-danger-soft'
          }`}
        >
          {line.kind === 'add' ? '+ ' : '− '}
          {line.text}
        </li>
      ))}
    </ul>
  )
}
