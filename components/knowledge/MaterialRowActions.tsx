'use client'
// Ações de uma linha: "Tentar de novo" (só onde repetir pode dar certo), "Editar" e o menu "…"
// (Ver trechos, Arquivar ou Restaurar). Enquanto uma ação roda, os botões ficam travados: duplo
// clique vale uma ação só.
import { RefreshCw } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { RowMenu } from '@/components/layout/RowMenu'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  archiveMaterial,
  reindexMaterial,
  restoreMaterial,
  type KnowledgeResult,
} from '@/lib/knowledge/actions'
import { canRetry } from '@/lib/knowledge/errors'
import type { MaterialRow } from '@/lib/knowledge/list'
import { ChunksDialog } from './ChunksDialog'
import { useKnowledgeError } from './use-knowledge-error'

export function MaterialRowActions({
  row,
  archivedTab,
  canEdit,
  onChanged,
  onEdit,
}: {
  row: MaterialRow
  archivedTab: boolean
  canEdit: boolean
  onChanged: () => void
  onEdit: () => void
}) {
  const t = useTranslations('knowledge')
  const clinic = useRenderedClinic()
  const message = useKnowledgeError()
  const [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState<'archive' | 'restore' | 'chunks' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const menuLabel = t('row.menu', { name: row.name })
  const retry =
    canEdit &&
    !archivedTab &&
    (row.status === 'failed' || row.status === 'no_key') &&
    canRetry(row.errorCode)

  const run = (call: () => Promise<KnowledgeResult>) => {
    setError(null)
    startTransition(async () => {
      const result = await call()
      if (result.ok) {
        setDialog(null)
        onChanged()
      } else setError(message(result.error))
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {retry ? (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => run(() => reindexMaterial(clinic, row.id))}
        >
          <RefreshCw aria-hidden="true" />
          {t('row.retry')}
        </Button>
      ) : null}
      {canEdit && !archivedTab ? (
        <Button type="button" variant="outline" disabled={pending} onClick={onEdit}>
          {t('row.edit')}
        </Button>
      ) : null}
      <RowMenu label={menuLabel} testId="material-menu" open={menu} onOpenChange={setMenu}>
        <DropdownMenuItem onSelect={() => setDialog('chunks')}>{t('row.chunks')}</DropdownMenuItem>
        {canEdit && !archivedTab ? (
          <DropdownMenuItem onSelect={() => setDialog('archive')}>
            {t('row.archive')}
          </DropdownMenuItem>
        ) : null}
        {canEdit && archivedTab ? (
          <DropdownMenuItem disabled={pending} onSelect={() => setDialog('restore')}>
            {t('row.restore')}
          </DropdownMenuItem>
        ) : null}
      </RowMenu>
      {error && !dialog ? <Alert variant="danger">{error}</Alert> : null}

      {dialog === 'archive' ? (
        <ConfirmDialog
          title={t('archive.title', { name: row.name })}
          description={t('archive.text')}
          confirmLabel={t('archive.confirm')}
          onConfirm={() => run(() => archiveMaterial(clinic, row.id))}
          onClose={() => setDialog(null)}
          pending={pending}
          error={error}
          returnFocusLabel={menuLabel}
        />
      ) : null}
      {dialog === 'restore' ? (
        <ConfirmDialog
          title={t('restore.title', { name: row.name })}
          description={t('restore.text')}
          confirmLabel={t('restore.confirm')}
          onConfirm={() => run(() => restoreMaterial(clinic, row.id))}
          onClose={() => setDialog(null)}
          pending={pending}
          error={error}
          returnFocusLabel={menuLabel}
        />
      ) : null}
      {dialog === 'chunks' ? <ChunksDialog row={row} onClose={() => setDialog(null)} /> : null}
    </div>
  )
}
