// A ponte entre o indexador e o banco (2.12b): cada chamada leva a clínica da linha do job, com os
// nomes certos de argumento das funções da 2.12a, e erro do banco vira exceção.
import { describe, expect, it } from 'vitest'
import { createKnowledgeIndexDb } from '@/lib/knowledge/indexer-db'
import type { AppSupabaseClient } from '@/lib/supabase/types'

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const SRC = '11111111-1111-4111-8111-111111111111'

function client(
  options: { row?: unknown; rpcData?: unknown; fail?: boolean; rpcError?: object } = {},
) {
  const calls: { name: string; args: unknown }[] = []
  const eq: [string, unknown][] = []
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      eq.push([column, value])
      return query
    },
    maybeSingle: async () => ({
      data: options.row ?? null,
      error: options.fail ? { code: 'XX000' } : null,
    }),
  }
  const fake = {
    from: (table: string) => {
      calls.push({ name: `from:${table}`, args: null })
      return query
    },
    rpc: async (name: string, args: unknown) => {
      calls.push({ name, args })
      if (options.rpcError) return { data: null, error: options.rpcError }
      return options.fail
        ? { data: null, error: { code: 'XX000' } }
        : { data: options.rpcData ?? null, error: null }
    },
  } as unknown as AppSupabaseClient
  return { fake, calls, eq }
}

describe('createKnowledgeIndexDb', () => {
  it('loadSource filtra pela clínica e devolve só o que o indexador usa', async () => {
    const { fake, eq } = client({
      row: {
        id: SRC,
        status: 'ready',
        archived_at: null,
        blob_path: `${ORG}/x.md`,
        file_ext: 'md',
        content_hash: 'h',
        active_version_id: 'v',
      },
    })
    expect(await createKnowledgeIndexDb(fake).loadSource(ORG, SRC)).toEqual({
      id: SRC,
      status: 'ready',
      archived: false,
      blobPath: `${ORG}/x.md`,
      fileExt: 'md',
      contentHash: 'h',
      activeVersionId: 'v',
    })
    expect(eq).toEqual([
      ['organization_id', ORG],
      ['id', SRC],
    ])
  })

  it('loadSource sem linha devolve nulo e erro do banco lança', async () => {
    expect(await createKnowledgeIndexDb(client().fake).loadSource(ORG, SRC)).toBeNull()
    await expect(
      createKnowledgeIndexDb(client({ fail: true }).fake).loadSource(ORG, SRC),
    ).rejects.toThrow(/XX000/)
  })

  it('as funções de escrita levam a clínica e os argumentos com os nomes do banco', async () => {
    const { fake, calls } = client({ rpcData: 'versao-1' })
    const db = createKnowledgeIndexDb(fake)
    expect(await db.beginVersion(ORG, SRC, 'modelo')).toBe('versao-1')
    await db.markSource(ORG, SRC, 'no_key', 'no_key', '1 hour')
    await db.markSource(ORG, SRC, 'failed', 'bad_path')
    expect(calls.map((c) => c.args)).toEqual([
      { p_org: ORG, p_source: SRC, p_model: 'modelo' },
      {
        p_org: ORG,
        p_source: SRC,
        p_status: 'no_key',
        p_error_code: 'no_key',
        p_retry_in: '1 hour',
      },
      { p_org: ORG, p_source: SRC, p_status: 'failed', p_error_code: 'bad_path' },
    ])
  })

  it('insertChunks e finishVersion', async () => {
    const chunk = { position: 0, content: 'a', content_hash: 'h', token_count: 1, embedding: [0.1] }
    const a = client({ rpcData: 1 })
    expect(await createKnowledgeIndexDb(a.fake).insertChunks(ORG, 'v', [chunk])).toBe(1)
    expect(a.calls[0]?.args).toEqual({ p_org: ORG, p_version: 'v', p_chunks: [chunk] })
    const b = client({ rpcData: true })
    expect(await createKnowledgeIndexDb(b.fake).finishVersion(ORG, 'v', 3, 'h', 'caminho')).toBe(
      true,
    )
    expect(b.calls[0]?.args).toEqual({
      p_org: ORG,
      p_version: 'v',
      p_expected: 3,
      p_content_hash: 'h',
      p_blob_path: 'caminho',
    })
  })

  it('erro de qualquer função do banco vira exceção com o código', async () => {
    const db = createKnowledgeIndexDb(client({ fail: true }).fake)
    await expect(db.beginVersion(ORG, SRC, 'm')).rejects.toThrow(/knowledge_begin_version.*XX000/)
    await expect(db.markSource(ORG, SRC, 'failed')).rejects.toThrow(/knowledge_mark_source/)
  })

  it('marcar o estado de um material apagado no meio da leitura não é falha (nada a marcar)', async () => {
    const gone = { code: 'P0001', message: 'not_found' }
    const db = createKnowledgeIndexDb(client({ rpcError: gone }).fake)
    await expect(db.markSource(ORG, SRC, 'failed', 'x')).resolves.toBeUndefined()
    // Outro P0001 (estado inválido) continua sendo erro de verdade.
    const bad = createKnowledgeIndexDb(
      client({ rpcError: { code: 'P0001', message: 'invalid_status' } }).fake,
    )
    await expect(bad.markSource(ORG, SRC, 'failed')).rejects.toThrow(/knowledge_mark_source/)
  })
})
