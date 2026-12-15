'use client'
// Conhecimento (B8Lista, B8Vazio; no celular, cartões B8CelLista): materiais da clínica, estado
// de leitura de cada um (Realtime), novo material, editar e "Testar busca".
import { BookOpen, Check, Plus, Search, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { loadKnowledge } from '@/lib/knowledge/actions'
import { failureKey } from '@/lib/knowledge/errors'
import { formatSize } from '@/lib/knowledge/format'
import type { KnowledgeScreen, MaterialRow } from '@/lib/knowledge/list'
import { MaterialRowActions } from './MaterialRowActions'
import { MaterialSheet, type SheetState } from './MaterialSheet'
import { SearchSheet } from './SearchSheet'
import { useKnowledgeError } from './use-knowledge-error'

type Tab = 'active' | 'archived'

export function KnowledgeView({
  initial,
  canEdit,
  isAdmin,
}: {
  initial: KnowledgeScreen
  canEdit: boolean
  isAdmin: boolean
}) {
  const t = useTranslations('knowledge')
  const clinic = useRenderedClinic()
  const message = useKnowledgeError()
  const [tab, setTab] = useState<Tab>('active')
  const [screen, setScreen] = useState(initial)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [searching, setSearching] = useState(false)

  // A releitura mais nova vence; um evento que chega durante uma leitura pede mais uma.
  const tabRef = useRef(tab)
  const running = useRef(false)
  const again = useRef(false)
  const reload = useCallback(async () => {
    if (running.current) {
      again.current = true
      return
    }
    running.current = true
    try {
      do {
        again.current = false
        const asked = tabRef.current
        const result = await loadKnowledge(clinic, asked === 'archived')
        // Trocou de aba no meio da leitura: ela já foi pedida de novo pela troca.
        if (asked !== tabRef.current) continue
        if (result.ok) {
          setScreen(result.screen)
          setLoadError(null)
        } else setLoadError(message(result.error))
      } while (again.current)
    } finally {
      running.current = false
    }
  }, [clinic, message])

  useEffect(() => {
    tabRef.current = tab
  }, [tab])
  const first = useRef(true)
  useEffect(() => {
    // O servidor já trouxe a aba "Ativos".
    if (first.current) {
      first.current = false
      return
    }
    void reload()
  }, [tab, reload])

  useRealtimeChannel({
    name: `knowledge-sources:${clinic}`,
    postgresChanges: {
      event: '*',
      table: 'knowledge_sources',
      filter: `organization_id=eq.${clinic}`,
    },
    onChange: () => void reload(),
  })

  const { rows, counts } = screen
  const total = counts.ready + counts.pending + counts.failed
  const empty = rows.length === 0
  const archivedTab = tab === 'archived'

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            <Button type="button" variant="ai" onClick={() => setSearching(true)}>
              <Search aria-hidden="true" />
              {t('testSearch')}
            </Button>
            {canEdit ? (
              <Button type="button" onClick={() => setSheet({ mode: 'new' })}>
                <Plus aria-hidden="true" />
                {t('add')}
              </Button>
            ) : null}
          </>
        }
      />
      {loadError ? (
        <Alert variant="danger" className="mb-4">
          {loadError}
        </Alert>
      ) : null}
      {empty && !archivedTab && total === 0 ? (
        <EmptyState
          title={t('empty.title')}
          description={t('empty.text')}
          icon={<BookOpen />}
          action={
            canEdit ? (
              <>
                <Button type="button" onClick={() => setSheet({ mode: 'new' })}>
                  <Plus aria-hidden="true" />
                  {t('empty.paste')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSheet({ mode: 'new', start: 'file' })}
                >
                  {t('empty.file')}
                </Button>
              </>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-ink">{t('show')}</span>
              <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
                <TabsList variant="default" aria-label={t('show')}>
                  <TabsTrigger value="active">{t('tabs.active')}</TabsTrigger>
                  <TabsTrigger value="archived">{t('tabs.archived')}</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            {!archivedTab ? (
              <p className="text-xs text-muted-foreground" data-testid="knowledge-summary">
                {t('summary', {
                  total,
                  ready: counts.ready,
                  pending: counts.pending,
                  failed: counts.failed,
                })}
              </p>
            ) : null}
          </div>
          {empty ? (
            <Card className="p-8 text-center text-muted-foreground">{t('empty.archived')}</Card>
          ) : (
            <Card className="gap-0 py-0">
              <Table className="table-cards" aria-label={t('title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('table.material')}</TableHead>
                    <TableHead>{t('table.state')}</TableHead>
                    <TableHead>{t('table.updated')}</TableHead>
                    <TableHead data-actions>{t('table.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id} data-testid="material-row">
                      <TableCell className="whitespace-normal max-tab:!block">
                        <p className="font-bold break-words text-ink">{row.name}</p>
                        <p className="text-xs break-words text-muted-foreground">
                          {row.kind === 'text'
                            ? t('kind.text')
                            : t('kind.file', {
                                name: row.fileName ?? row.fileExt,
                                size: formatSize(row.fileSize),
                              })}
                        </p>
                      </TableCell>
                      <TableCell data-label={t('table.state')} className="whitespace-normal">
                        <StatusCell row={row} isAdmin={isAdmin} />
                      </TableCell>
                      <TableCell data-label={t('table.updated')} className="whitespace-normal">
                        {row.updatedBy
                          ? t('updatedBy', { when: row.updatedLabel, who: row.updatedBy })
                          : row.updatedLabel}
                      </TableCell>
                      <TableCell data-actions data-label={t('table.actions')}>
                        <MaterialRowActions
                          row={row}
                          archivedTab={archivedTab}
                          canEdit={canEdit}
                          onChanged={() => void reload()}
                          onEdit={() => setSheet({ mode: 'edit', row })}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </div>
      )}
      {sheet ? (
        <MaterialSheet
          state={sheet}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null)
            void reload()
          }}
        />
      ) : null}
      {searching ? (
        <SearchSheet
          rows={rows}
          canEdit={canEdit}
          onClose={() => setSearching(false)}
          onCreate={(question) => {
            setSearching(false)
            setSheet({ mode: 'new', prefill: question })
          }}
        />
      ) : null}
    </>
  )
}

function StatusCell({ row, isAdmin }: { row: MaterialRow; isAdmin: boolean }) {
  const t = useTranslations('knowledge')
  const e = useTranslations('knowledge.errors')
  if (row.status === 'ready') {
    return (
      <Badge variant="ok">
        <Check aria-hidden="true" />
        {t('status.ready')}
      </Badge>
    )
  }
  if (row.status === 'pending' || row.status === 'indexing') {
    return <Badge variant="warn">{t('status.reading')}</Badge>
  }
  if (row.status === 'archived') return <Badge variant="neutral">{t('status.archived')}</Badge>
  if (row.status === 'no_key') {
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge variant="danger">
          <TriangleAlert aria-hidden="true" />
          {t('status.noKey')}
        </Badge>
        <p className="text-xs text-danger">
          {isAdmin ? t('noKey.admin') : t('noKey.member')}{' '}
          {isAdmin ? (
            <Link href="/ia/chaves" className="font-semibold underline">
              {t('noKey.link')}
            </Link>
          ) : null}
        </p>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant="danger">
        <TriangleAlert aria-hidden="true" />
        {t('status.failed')}
      </Badge>
      <p className="text-xs text-danger" data-testid="material-error">
        {e(failureKey(row.errorCode) as 'generic')}
      </p>
    </div>
  )
}
