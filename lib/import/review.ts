// O que a revisão mostra no navegador e o que as ações devolvem. Módulo puro.
import type { ImportFileCode } from './parse'
import type { ImportError, ImportWarning, ReviewRow } from './validate'

export type ReviewItem = {
  line: number
  status: ReviewRow['status']
  errors: ImportError[]
  warnings: ImportWarning[]
  name: string
  phone: string | null
  /** Mascarado: é o que aparece. */
  taxId: string | null
  /** Do próprio arquivo de quem enviou: serve só à busca na tela. */
  taxSearch: string
  active: boolean
}

export type ImportErrorKey =
  'forbidden' | 'clinicChanged' | 'generic' | 'nothing_to_import' | ImportFileCode

export type ReviewState = {
  ok: boolean
  error: ImportErrorKey | null
  review?: { fileName: string; items: ReviewItem[] }
}

export type RunState = {
  ok: boolean
  error: ImportErrorKey | null
  result?: { imported: number; skipped: number; errors: number }
}

export const importable = (status: ReviewRow['status']) =>
  status === 'ready' || status === 'warning'
