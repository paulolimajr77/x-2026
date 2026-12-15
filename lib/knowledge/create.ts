// SÓ SERVIDOR. Cria um material na ordem do Deskcomm (sources/upload/route.ts): o arquivo sobe para o
// Storage, o texto é extraído só para RECUSAR na hora o que não se lê (a pessoa ainda está olhando
// a tela) e só então a fonte nasce no banco, que enfileira a indexação. Qualquer passo que falha
// apaga o arquivo que acabou de subir: nunca fica arquivo sem fonte nem fonte sem arquivo.
// Diferença: o texto é extraído dos bytes que já estão na memória (o Deskcomm baixa de novo).
import 'server-only'
import { randomUUID } from 'node:crypto'
import { logError } from '@/lib/observability/log-error'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { dbErrorKey, extractErrorKey } from './errors'
import { ExtractError, extractText } from './extract'
import { deleteKnowledgeFile, uploadKnowledgeFile } from './storage'
import { MAX_UPLOAD_BYTES, type UploadExt } from './upload'

export type CreateMaterialInput = {
  name: string
  kind: 'text' | 'file'
  /** Só em `kind = 'file'`. */
  fileName: string | null
  ext: UploadExt
  bytes: Uint8Array
}

export type CreateMaterialResult = { ok: true; id: string } | { ok: false; error: string }

type Deps = {
  upload?: typeof uploadKnowledgeFile
  remove?: typeof deleteKnowledgeFile
  extract?: typeof extractText
  newId?: () => string
}

export async function createMaterial(
  db: AppSupabaseClient,
  orgId: string,
  input: CreateMaterialInput,
  deps: Deps = {},
): Promise<CreateMaterialResult> {
  const upload = deps.upload ?? uploadKnowledgeFile
  const remove = deps.remove ?? deleteKnowledgeFile
  const extract = deps.extract ?? extractText

  if (input.bytes.length === 0) return { ok: false, error: 'fileEmpty' }
  if (input.bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: 'payloadTooLarge' }

  const path = `${orgId}/${(deps.newId ?? randomUUID)()}.${input.ext}`
  const stored = await upload(orgId, path, input.bytes, input.ext)
  if (!stored.ok) return { ok: false, error: 'storageUnavailable' }

  const discard = async (error: string): Promise<CreateMaterialResult> => {
    if (!(await remove(orgId, path))) {
      logError('conhecimento: arquivo órfão no Storage depois de falha no envio', {
        route: 'knowledge',
        orgId,
      })
    }
    return { ok: false, error }
  }

  try {
    await extract(input.bytes, input.ext)
  } catch (error) {
    if (error instanceof ExtractError) return discard(extractErrorKey(error.code))
    logError('conhecimento: leitura do arquivo falhou', { route: 'knowledge', orgId })
    return discard('generic')
  }

  const created = await db.rpc('create_knowledge_source', {
    p_org: orgId,
    p_name: input.name,
    p_kind: input.kind,
    // O banco exige nulo em texto colado; o tipo gerado não sabe.
    p_file_name: input.fileName as string,
    p_file_ext: input.ext,
    p_file_size: input.bytes.length,
    p_blob_path: path,
  })
  if (created.error || !created.data) {
    const key = created.error ? dbErrorKey(created.error) : null
    if (!key) logError(created.error?.message ?? 'sem id', { route: 'knowledge', orgId })
    return discard(key ?? 'generic')
  }
  return { ok: true, id: created.data }
}
