'use client'
// Lista de agentes (B7Lista; no celular, cartões).
import { Bot, Check, Plus } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { filtrarAgentes } from '@/lib/ai/agents/filtrar-agentes'
import type { AgentListItem, AgentState } from '@/lib/ai/agents/read'
import { AgentRowActions } from './AgentRowActions'
import { CreateAgentDialog } from './CreateAgentDialog'

const STATES: Record<AgentState, 'ok' | 'warn' | 'neutral'> = {
  active: 'ok',
  paused: 'warn',
  unpublished: 'neutral',
}

// A linha abre o agente sem onClick: cada célula leva o seu link invisível (fora do leitor de tela e
// do Tab). Um link só esticado pela linha pede `relative` no <tr>, que o Safari < 27 ignora.
function CellLink({ id }: { id: string }) {
  return (
    <Link
      href={`/ia/agentes/${id}`}
      aria-hidden="true"
      tabIndex={-1}
      className="absolute inset-0 size-full max-tab:!col-[1/-1]"
    />
  )
}

export function AgentsList({ agents, canEdit }: { agents: AgentListItem[]; canEdit: boolean }) {
  const t = useTranslations('agents')
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [state, setState] = useState<AgentState | ''>('')
  const shown = filtrarAgentes(
    agents.filter((agent) => !state || agent.state === state),
    query,
  )

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          canEdit ? (
            <Button type="button" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              {t('create.open')}
            </Button>
          ) : undefined
        }
      />
      {agents.length === 0 ? (
        <EmptyState title={t('empty.title')} description={t('empty.text')} icon={<Bot />} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2.5">
            <Input
              type="search"
              className="max-w-xs max-tab:max-w-none"
              aria-label={t('search')}
              placeholder={t('search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="w-48 max-tab:w-full">
              <NativeSelect
                aria-label={t('table.state')}
                value={state}
                onChange={(e) => setState(e.target.value as AgentState | '')}
              >
                <NativeSelectOption value="">{t('allStates')}</NativeSelectOption>
                {Object.keys(STATES).map((key) => (
                  <NativeSelectOption key={key} value={key}>
                    {t(`state.${key as AgentState}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
          {shown.length === 0 ? (
            <Card className="p-8 text-center text-muted-foreground">{t('noMatch')}</Card>
          ) : (
            <Card className="gap-0 py-0">
              <Table className="table-cards" aria-label={t('title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('table.agent')}</TableHead>
                    <TableHead>{t('table.state')}</TableHead>
                    <TableHead>{t('table.mode')}</TableHead>
                    <TableHead>{t('table.version')}</TableHead>
                    <TableHead>{t('table.channels')}</TableHead>
                    {canEdit ? <TableHead data-actions>{t('table.actions')}</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((agent) => (
                    <TableRow
                      key={agent.id}
                      className="has-[a:focus-visible]:outline-3 has-[a:focus-visible]:-outline-offset-3 has-[a:focus-visible]:outline-(--p)"
                    >
                      <TableCell className="relative whitespace-normal max-tab:!block">
                        <Link
                          href={`/ia/agentes/${agent.id}`}
                          className="font-bold wrap-anywhere text-ink after:absolute after:inset-0 hover:underline"
                        >
                          {agent.name}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {t(`purpose.${agent.purpose}`)}
                        </p>
                      </TableCell>
                      <TableCell data-label={t('table.state')} className="relative">
                        <CellLink id={agent.id} />
                        <Badge variant={STATES[agent.state]}>
                          {agent.state === 'active' ? <Check aria-hidden="true" /> : null}
                          {t(`state.${agent.state}`)}
                        </Badge>
                      </TableCell>
                      <TableCell data-label={t('table.mode')} className="relative">
                        <CellLink id={agent.id} />
                        <span>{t(`mode.${agent.mode}`)}</span>
                      </TableCell>
                      <TableCell data-label={t('table.version')} className="relative">
                        <CellLink id={agent.id} />
                        <div className="flex flex-col items-start gap-1">
                          {agent.liveVersion === null
                            ? t('neverPublished')
                            : t('versionLive', { number: agent.liveVersion })}
                          {agent.draftChanged ? (
                            <Badge variant="warn">{t('draftChanged')}</Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell
                        data-label={t('table.channels')}
                        className="relative whitespace-normal"
                      >
                        <CellLink id={agent.id} />
                        {agent.channels.length === 0 ? (
                          <span className="text-muted-foreground">{t('noChannels')}</span>
                        ) : (
                          <span className="break-words">{agent.channels.join(', ')}</span>
                        )}
                      </TableCell>
                      {canEdit ? (
                        <TableCell data-actions data-label={t('table.actions')}>
                          <AgentRowActions agent={agent} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </div>
      )}
      {creating ? <CreateAgentDialog onClose={() => setCreating(false)} /> : null}
    </>
  )
}
