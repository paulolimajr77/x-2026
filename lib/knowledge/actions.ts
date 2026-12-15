'use server'
// Ações de Inteligência › Conhecimento (2.12c). A clínica é a ativa (getOrgForWrite); o banco
// confere de novo permissão e módulo em cada função. Os erros são chaves de knowledge.errors.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { checkPermission, hasModule } from '@/lib/auth/guards'
import { logError } from '@/lib/observability/log-error'
import { createAuditedServerClient, getSessionUser } from '@/lib/supabase/server'
import { embedQuestionAsServer } from '@/lib/supabase/ai-meter'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { createMaterial } from './create'
import { dbErrorKey } from './errors'
import { ExtractError, extractText } from './extract'
import { readKnowledge, type KnowledgeScreen } from './list'
import { allowSearch, similarityBand } from './search-test'
import { deleteKnowledgeFile, downloadKnowledgeFile, uploadKnowledgeFile } from './storage'
import { materialNameSchema, materialTextSchema, searchQuestionSchema } from './validation'

export type KnowledgeResult<T = object> = ({ ok: true } & T) | { ok: false; error: string }

const id = z.uuid('generic')
const seen = z.string('generic').max(40, 'generic')

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

type Permission = 'ai_channels.agents_view' | 'ai_channels.agents_edit'

/** Clínica ativa conferida, permissão, módulo e entrada validada, nesta ordem, antes de qualquer trabalho. */
async function asClinic<T, R>(
  renderedOrgId: string,
  permission: Permission,
  input: z.ZodSafeParseResult<T>,
  work: (data: T, db: AppSupabaseClient, org: ActiveOrg) => Promise<KnowledgeResult<R>>,
): Promise<KnowledgeResult<R>> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  if (!input.success) return fail(input.error.issues[0].message)
  if (!(await checkPermission(permission)).allowed) return fail('forbidden')
  if (!(await hasModule('ai_agent'))) return fail('moduleOff')
  const db = await createAuditedServerClient()
  if (!db) return fail('forbidden')
  return work(input.data, db, org)
}

/** Erro do banco → chave; o que não se conhece é registrado e vira `generic`. */
function dbFailure(error: { code?: string; message: string }, orgId: string) {
  const key = dbErrorKey(error)
  if (!key) logError(error.message, { route: 'knowledge', orgId })
  return fail(key ?? 'generic')
}

// Sem revalidatePath: a tela relê a lista por `loadKnowledge` (e pelo Realtime) depois de cada ação.
const done = <R extends object>(extra?: R) =>
  ({ ok: true as const, ...extra }) as KnowledgeResult<R>

/** Lista e contadores (a tela relê no Realtime e ao trocar de aba). */
export async function loadKnowledge(
  renderedOrgId: string,
  archived: boolean,
): Promise<KnowledgeResult<{ screen: KnowledgeScreen }>> {
  const input = z.boolean('generic').safeParse(archived)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (flag, db, org) => {
    try {
      return { ok: true, screen: await readKnowledge(db, org, flag) }
    } catch (error) {
      logError(error instanceof Error ? error.message : 'falha', {
        route: 'knowledge',
        orgId: org.id,
      })
      return fail('generic')
    }
  })
}

/** Texto colado: guardado como `.md` pelo mesmo caminho do arquivo. */
export async function createTextMaterial(renderedOrgId: string, values: unknown) {
  const input = z.object({ name: materialNameSchema, text: materialTextSchema }).safeParse(values)
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, org) => {
    const created = await createMaterial(db, org.id, {
      name: data.name,
      kind: 'text',
      fileName: null,
      ext: 'md',
      bytes: new TextEncoder().encode(data.text),
    })
    return created.ok ? done({ id: created.id }) : fail(created.error)
  })
}

/** O texto atual de um material colado, para encher o editor. Só quem pode editar lê. */
export async function readTextMaterial(renderedOrgId: string, materialId: string) {
  const input = id.safeParse(materialId)
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (target, db, org) => {
    const { data, error } = await db
      .from('knowledge_sources')
      .select('name, kind, blob_path, updated_at, archived_at')
      .eq('organization_id', org.id)
      .eq('id', target)
      .maybeSingle()
    if (error) return dbFailure(error, org.id)
    if (!data) return fail('notFound')
    if (data.kind !== 'text') return fail('notText')
    if (data.archived_at) return fail('sourceArchived')
    const file = await downloadKnowledgeFile(org.id, data.blob_path)
    if (!file.ok) return fail(file.error === 'file_missing' ? 'fileMissing' : 'storageUnavailable')
    return {
      ok: true,
      name: data.name,
      text: new TextDecoder().decode(file.bytes),
      // O carimbo que volta ao guardar: outra pessoa editou nesse meio tempo → `versionChanged`.
      seen: data.updated_at,
    }
  })
}

/**
 * Guarda o texto: grava o `.md` novo → `update_knowledge_text` (que confere o carimbo) → apaga o
 * antigo que a função devolve. Carimbo velho apaga o novo e avisa; falha ao apagar o antigo é
 * arquivo órfão no log, nunca erro na tela.
 */
export async function saveTextMaterial(
  renderedOrgId: string,
  materialId: string,
  values: unknown,
  seenAt: string,
) {
  const input = z
    .object({ id, text: materialTextSchema, seen })
    .safeParse({ id: materialId, text: (values as { text?: unknown } | null)?.text, seen: seenAt })
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (data, db, org) => {
    const bytes = new TextEncoder().encode(data.text)
    try {
      await extractText(bytes, 'md')
    } catch (error) {
      return fail(error instanceof ExtractError ? 'fileEmpty' : 'generic')
    }
    const path = `${org.id}/${randomUUID()}.md`
    const stored = await uploadKnowledgeFile(org.id, path, bytes, 'md')
    if (!stored.ok) return fail('storageUnavailable')

    const saved = await db.rpc('update_knowledge_text', {
      p_org: org.id,
      p_id: data.id,
      p_blob_path: path,
      p_file_size: bytes.length,
      p_seen: data.seen,
    })
    if (saved.error || !saved.data) {
      if (!(await deleteKnowledgeFile(org.id, path))) {
        logError('conhecimento: arquivo órfão no Storage depois de falha ao guardar', {
          route: 'knowledge',
          orgId: org.id,
        })
      }
      return saved.error ? dbFailure(saved.error, org.id) : fail('generic')
    }
    if (saved.data !== path && !(await deleteKnowledgeFile(org.id, saved.data))) {
      logError('conhecimento: arquivo antigo não apagado ao guardar o texto', {
        route: 'knowledge',
        orgId: org.id,
      })
    }
    return done()
  })
}

async function simple(
  renderedOrgId: string,
  input: z.ZodSafeParseResult<string>,
  call: (
    db: AppSupabaseClient,
    orgId: string,
    target: string,
  ) => PromiseLike<{
    error: { code?: string; message: string } | null
  }>,
) {
  return asClinic(renderedOrgId, 'ai_channels.agents_edit', input, async (target, db, org) => {
    const { error } = await call(db, org.id, target)
    return error ? dbFailure(error, org.id) : done()
  })
}

export async function renameMaterial(renderedOrgId: string, materialId: string, name: string) {
  const parsed = materialNameSchema.safeParse(name)
  if (!parsed.success) {
    // Quem não é da clínica ativa recebe a recusa dela antes da validação do nome.
    const { org, refusal } = await getOrgForWrite(renderedOrgId)
    return fail(org ? parsed.error.issues[0].message : refusal)
  }
  return simple(renderedOrgId, id.safeParse(materialId), (db, p_org, p_id) =>
    db.rpc('rename_knowledge_source', { p_org, p_id, p_name: parsed.data }),
  )
}

export async function archiveMaterial(renderedOrgId: string, materialId: string) {
  const input = id.safeParse(materialId)
  return simple(renderedOrgId, input, (db, p_org, p_id) =>
    db.rpc('archive_knowledge_source', { p_org, p_id }),
  )
}

export async function restoreMaterial(renderedOrgId: string, materialId: string) {
  const input = id.safeParse(materialId)
  return simple(renderedOrgId, input, (db, p_org, p_id) =>
    db.rpc('restore_knowledge_source', { p_org, p_id }),
  )
}

/** "Tentar de novo". */
export async function reindexMaterial(renderedOrgId: string, materialId: string) {
  const input = id.safeParse(materialId)
  return simple(renderedOrgId, input, (db, p_org, p_id) =>
    db.rpc('reindex_knowledge_source', { p_org, p_id }),
  )
}

export type Chunk = { position: number; content: string }

/** "Ver trechos": o que o agente lê do material (até 200, sem o vetor). */
export async function listMaterialChunks(renderedOrgId: string, materialId: string) {
  const input = id.safeParse(materialId)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (target, db, org) => {
    const { data, error } = await db.rpc('knowledge_source_chunks', { p_org: org.id, p_id: target })
    if (error) return dbFailure(error, org.id)
    return {
      ok: true,
      chunks: data.map((c): Chunk => ({ position: c.position, content: c.content })),
    }
  })
}

export type SearchHit = {
  sourceId: string
  sourceName: string
  content: string
  score: number
  band: 'high' | 'medium'
}

/**
 * "Testar busca": o que o agente acharia. Não grava `knowledge_searches` (a tabela não diz quem
 * perguntou e misturaria o teste da equipe com a medição dos turnos do agente).
 */
export async function testKnowledgeSearch(renderedOrgId: string, question: string) {
  const input = searchQuestionSchema.safeParse(question)
  return asClinic(renderedOrgId, 'ai_channels.agents_view', input, async (text, db, org) => {
    const user = await getSessionUser()
    if (!user || !allowSearch(user.id, org.id)) return fail('rateLimited')

    const embedded = await embedQuestionAsServer(org.id, text)
    // Nada indexado ainda: não há o que achar (a tela diz "nada parecido").
    if (!embedded.ok && embedded.reason === 'unpinned') return { ok: true, hits: [] as SearchHit[] }
    if (!embedded.ok) {
      const keys: Record<string, string> = {
        no_key: 'noKey',
        module_off: 'moduleOff',
        budget: 'aiBudget',
      }
      const key = keys[embedded.reason]
      return fail(key ?? 'searchFailed')
    }
    const matched = await db.rpc('knowledge_test_match', {
      p_org: org.id,
      p_embedding: `[${embedded.embedding.join(',')}]`,
      p_k: 5,
      p_model: embedded.model,
    })
    if (matched.error) return dbFailure(matched.error, org.id)
    const hits = matched.data.flatMap((row): SearchHit[] => {
      const band = similarityBand(row.score)
      return band
        ? [
            {
              sourceId: row.source_id,
              sourceName: row.source_name,
              content: row.content,
              score: row.score,
              band,
            },
          ]
        : []
    })
    return { ok: true, hits }
  })
}
