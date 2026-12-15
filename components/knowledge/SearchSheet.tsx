'use client'
// "Testar busca" (B8Busca, B8SemResultado): o que o agente encontraria para uma pergunta. Nada é
// enviado a ninguém e nada é gravado.
import { Plus, Search, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { testKnowledgeSearch, type SearchHit } from '@/lib/knowledge/actions'
import { formatSize } from '@/lib/knowledge/format'
import type { MaterialRow } from '@/lib/knowledge/list'
import { useKnowledgeError } from './use-knowledge-error'

const FORM = 'knowledge-search'

export function SearchSheet({
  rows,
  canEdit,
  onClose,
  onCreate,
}: {
  rows: MaterialRow[]
  canEdit: boolean
  onClose: () => void
  onCreate: (question: string) => void
}) {
  const t = useTranslations('knowledge')
  const clinic = useRenderedClinic()
  const message = useKnowledgeError()
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await testKnowledgeSearch(clinic, question)
      if (result.ok) {
        setHits(result.hits)
        setAsked(question.trim())
      } else {
        setHits(null)
        setError(message(result.error))
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const kindOf = (id: string) => {
    const row = rows.find((r) => r.id === id)
    if (!row) return null
    return row.kind === 'text'
      ? t('kind.text')
      : t('kind.file', {
          name: row.fileName ?? row.fileExt,
          size: formatSize(row.fileSize),
        })
  }
  const sources = new Set(hits?.map((h) => h.sourceId)).size

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('search.title')}
      subtitle={t('search.subtitle')}
      cancelLabel={t('new.close')}
    >
      <div className="flex flex-col gap-4">
        <form id={FORM} noValidate onSubmit={submit} className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="knowledge-question">{t('search.question')}</FieldLabel>
          <div className="flex gap-2">
            <Field className="min-w-0 flex-1">
              <Input
                id="knowledge-question"
                value={question}
                maxLength={1000}
                onChange={(e) => setQuestion(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy}>
              <Search aria-hidden="true" />
              {busy ? t('search.going') : t('search.go')}
            </Button>
          </div>
        </form>
        {error ? <Alert variant="danger">{error}</Alert> : null}
        {hits && hits.length === 0 ? (
          <>
            <Alert variant="warn" data-testid="search-none">
              <TriangleAlert aria-hidden="true" />
              <span>
                <strong>{t('search.none')}</strong> {t('search.noneText')}
              </span>
            </Alert>
            {canEdit ? (
              <Button type="button" variant="outline" onClick={() => onCreate(asked)}>
                <Plus aria-hidden="true" />
                {t('search.create')}
              </Button>
            ) : null}
          </>
        ) : null}
        {hits && hits.length > 0 ? (
          <>
            <Alert variant="ai">{t('search.found', { count: sources })}</Alert>
            <ul className="flex flex-col gap-4" data-testid="search-hits">
              {hits.map((hit, index) => (
                <li key={`${hit.sourceId}-${index}`} className="flex flex-col gap-2 border-t pt-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold break-words text-ink">{hit.sourceName}</p>
                    <Badge variant="ai">{t(`search.${hit.band}`)}</Badge>
                  </div>
                  {kindOf(hit.sourceId) ? (
                    <p className="text-xs text-muted-foreground">{kindOf(hit.sourceId)}</p>
                  ) : null}
                  <p className="break-words whitespace-pre-wrap">{hit.content}</p>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </SidePanel>
  )
}
