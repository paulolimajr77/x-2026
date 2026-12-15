'use client'
// "Ver trechos": o que o agente lê de um material (até 200 trechos, só texto).
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { listMaterialChunks, type Chunk } from '@/lib/knowledge/actions'
import type { MaterialRow } from '@/lib/knowledge/list'
import { useKnowledgeError } from './use-knowledge-error'

const LIMIT = 200

export function ChunksDialog({ row, onClose }: { row: MaterialRow; onClose: () => void }) {
  const t = useTranslations('knowledge')
  const clinic = useRenderedClinic()
  const message = useKnowledgeError()
  const [state, setState] = useState<{ chunks: Chunk[] } | { error: string } | null>(null)

  useEffect(() => {
    let alive = true
    void listMaterialChunks(clinic, row.id).then((result) => {
      if (alive) setState(result.ok ? { chunks: result.chunks } : { error: message(result.error) })
    })
    return () => {
      alive = false
    }
  }, [clinic, row.id, message])

  return (
    <CenterDialog
      title={t('chunks.title', { name: row.name })}
      onClose={onClose}
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {t('new.close')}
        </Button>
      }
    >
      {state === null ? (
        <p className="text-muted-foreground">{t('chunks.loading')}</p>
      ) : 'error' in state ? (
        <Alert variant="danger">{state.error}</Alert>
      ) : state.chunks.length === 0 ? (
        <p className="text-muted-foreground">{t('chunks.empty')}</p>
      ) : (
        <ol className="flex flex-col gap-3" data-testid="chunks-list">
          {state.chunks.map((chunk) => (
            <li key={chunk.position} className="rounded-lg border p-3">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">
                {t('chunks.item', { number: chunk.position + 1 })}
              </p>
              <p className="break-words whitespace-pre-wrap">{chunk.content}</p>
            </li>
          ))}
          {state.chunks.length >= LIMIT ? (
            <li className="text-xs text-muted-foreground">{t('chunks.limit', { count: LIMIT })}</li>
          ) : null}
        </ol>
      )}
    </CenterDialog>
  )
}
