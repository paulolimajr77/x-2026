'use client'
// Desempenho › Histórico de versões (B7Versoes, B7Voltar): versões publicadas, comparar e voltar.
// Voltar cria uma versão nova igual à escolhida e publica; nenhuma é apagada.
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { revertAgent } from '@/lib/ai/agents/actions'
import type { AgentDetail, AgentVersion } from '@/lib/ai/agents/read'
import { formatInstant } from '@/lib/dates'
import { useAgentError } from './use-agent-error'
import { VersionDiff } from './VersionDiff'

export function VersionHistory({
  agent,
  canEdit,
  canPublish,
  dayOf,
  timezone,
}: {
  agent: AgentDetail
  canEdit: boolean
  canPublish: boolean
  dayOf: (iso: string) => string
  timezone: string
}) {
  const t = useTranslations('agents.history')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const message = useAgentError()
  const [compare, setCompare] = useState<{ from: AgentVersion; to: AgentVersion } | null>(null)
  const [back, setBack] = useState<AgentVersion | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const { published, draft } = agent
  const rows = agent.versions.filter((v) => v.publishedAt !== null)
  const next = Math.max(0, ...agent.versions.map((v) => v.number)) + 1

  const revert = (version: AgentVersion) => {
    setError(null)
    startTransition(async () => {
      const result = await revertAgent(clinic, agent.id, version.id, '')
      if (!result.ok) return setError(message(result.error))
      setBack(null)
      setCompare(null)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {t('inTab')}
        <Badge variant="neutral">{t('runsTitle')}</Badge>
        <Badge variant="neutral">{t('title')}</Badge>
        <Badge variant="neutral">{t('proposalsTitle')}</Badge>
      </p>
      <h2 className="text-lg font-bold text-ink">{t('title')}</h2>
      {rows.length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">{t('none')}</Card>
      ) : (
        <Card className="gap-0 py-0">
          <Table className="table-cards" aria-label={t('title')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('version')}</TableHead>
                <TableHead>{t('publishedAt')}</TableHead>
                <TableHead>{t('by')}</TableHead>
                <TableHead>{t('note')}</TableHead>
                <TableHead data-actions>
                  <span className="sr-only">{t('actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((version) => {
                const isLive = version.id === published?.id
                return (
                  <TableRow key={version.id}>
                    <TableCell className="font-bold max-tab:!block">
                      v{version.number}
                      {isLive ? (
                        <Badge variant="ok" className="ml-2">
                          {t('live')}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell data-label={t('publishedAt')}>
                      {formatInstant(version.publishedAt!, locale, timezone, 'dateTime')}
                    </TableCell>
                    <TableCell data-label={t('by')}>{version.publishedBy ?? '—'}</TableCell>
                    <TableCell data-label={t('note')} className="whitespace-normal break-words">
                      {version.note || '—'}
                    </TableCell>
                    <TableCell data-actions>
                      <div className="flex flex-wrap gap-2">
                        {isLive && draft ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setCompare({ from: version, to: draft })}
                          >
                            {t('compareDraft')}
                          </Button>
                        ) : null}
                        {!isLive && published ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setCompare({ from: version, to: published })}
                          >
                            {t('compare')}
                          </Button>
                        ) : null}
                        {!isLive && (canEdit || canPublish) ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!canPublish || pending}
                            onClick={() => {
                              setError(null)
                              setBack(version)
                            }}
                          >
                            {t('revert')}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      )}
      {compare ? (
        <VersionDiff
          from={compare.from}
          to={compare.to}
          isDraft={compare.to.id === draft?.id}
          channels={agent.channels}
        />
      ) : null}
      {back ? (
        <ConfirmDialog
          title={t('backTitle', { number: back.number })}
          description={t('backText', { number: back.number, next })}
          confirmLabel={t('backConfirm', { number: back.number })}
          onConfirm={() => revert(back)}
          onClose={() => setBack(null)}
          pending={pending}
          error={error}
        >
          <p className="text-sm">{t('backBody', { date: dayOf(back.publishedAt!) })}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  )
}
