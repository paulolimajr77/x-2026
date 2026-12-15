// Job kb_index (2.12b): o payload é só o id do material, a clínica é a da linha do job e o handler
// nunca deixa uma falha do conteúdo derrubar o worker.
import { describe, expect, it, vi } from 'vitest'
import type { IndexerDeps, KnowledgeIndexDb } from '@/lib/knowledge/indexer'
import { createKbIndexHandler } from '@/workers/agent/handlers/kb-index'

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const SRC = '11111111-1111-4111-8111-111111111111'

function deps(over: Partial<KnowledgeIndexDb> = {}) {
  const loadSource = vi.fn(async () => null)
  const markSource = vi.fn(async () => {})
  const db: KnowledgeIndexDb = {
    loadSource,
    beginVersion: vi.fn(),
    insertChunks: vi.fn(),
    finishVersion: vi.fn(),
    markSource,
    ...over,
  }
  const d: IndexerDeps = {
    db,
    resolveFamily: vi.fn(),
    embed: vi.fn(),
    download: vi.fn(),
    warn: vi.fn(),
  }
  return { d, loadSource, markSource }
}

describe('createKbIndexHandler', () => {
  it('o payload só aceita source_id (uuid): campo a mais, como organization_id, recusa o job', () => {
    const { payload } = createKbIndexHandler(deps().d)
    expect(payload.safeParse({ source_id: SRC }).success).toBe(true)
    expect(payload.safeParse({ source_id: SRC, organization_id: OTHER }).success).toBe(false)
    expect(payload.safeParse({ source_id: 'nao-e-uuid' }).success).toBe(false)
    expect(payload.safeParse({}).success).toBe(false)
  })

  it('a clínica é SEMPRE a da linha do job', async () => {
    const { d, loadSource } = deps()
    const handler = createKbIndexHandler(d)
    expect(handler.kind).toBe('kb_index')
    expect(await handler.run({ id: 1, organizationId: ORG, payload: { source_id: SRC } })).toEqual({
      ok: true,
    })
    expect(loadSource).toHaveBeenCalledWith(ORG, SRC)
  })

  it('erro transitório de banco ou rede: o job volta para a fila e o material NÃO é marcado', async () => {
    const { d, markSource } = deps({
      loadSource: vi.fn(async () => {
        throw new Error('banco caiu')
      }),
    })
    const result = await createKbIndexHandler(d).run({
      id: 1,
      organizationId: ORG,
      payload: { source_id: SRC },
    })
    expect(result).toMatchObject({ ok: false, error: 'worker_error', retryInSeconds: 60 })
    expect(markSource).not.toHaveBeenCalled()
  })

  it('na última tentativa o material vira falha (retries_exhausted) em vez de ficar preso', async () => {
    const { d, markSource } = deps({
      loadSource: vi.fn(async () => {
        throw new Error('banco caiu')
      }),
    })
    const handler = createKbIndexHandler(d)
    const base = { id: 1, organizationId: ORG, payload: { source_id: SRC } }
    expect(await handler.run({ ...base, attempts: 4 })).toMatchObject({ ok: false })
    expect(markSource).not.toHaveBeenCalled()
    expect(await handler.run({ ...base, attempts: 5 })).toEqual({ ok: true })
    expect(markSource).toHaveBeenCalledWith(ORG, SRC, 'failed', 'retries_exhausted')
  })

  it('na última tentativa, se marcar a falha também falhar, o job falha (não finge sucesso)', async () => {
    const { d } = deps({
      loadSource: vi.fn(async () => {
        throw new Error('banco caiu')
      }),
      markSource: vi.fn(async () => {
        throw new Error('banco caiu de novo')
      }),
    })
    const result = await createKbIndexHandler(d).run({
      id: 1,
      organizationId: ORG,
      payload: { source_id: SRC },
      attempts: 5,
    })
    expect(result).toMatchObject({ ok: false, error: 'worker_error' })
  })

  it('na última tentativa com o provedor fora do ar (retry) também marca falha', async () => {
    const { d, markSource } = deps({ loadSource: vi.fn(async () => null) })
    d.download = vi.fn(async () => ({ ok: false as const, error: 'storage_unavailable' as const }))
    d.db.loadSource = vi.fn(async () => ({
      id: SRC,
      organizationId: ORG,
      status: 'pending' as const,
      archived: false,
      blobPath: `${ORG}/22222222-2222-4222-8222-222222222222.md`,
      fileExt: 'md',
      contentHash: null,
      activeVersionId: null,
    }))
    const handler = createKbIndexHandler(d)
    const base = { id: 1, organizationId: ORG, payload: { source_id: SRC } }
    expect(await handler.run({ ...base, attempts: 2 })).toMatchObject({
      ok: false,
      retryInSeconds: 300,
    })
    expect(await handler.run({ ...base, attempts: 5 })).toEqual({ ok: true })
    expect(markSource).toHaveBeenCalledWith(ORG, SRC, 'failed', 'retries_exhausted')
  })

  it('Storage fora do ar: o job volta para a fila sem marcar o material como falho', async () => {
    const { d, markSource } = deps({
      loadSource: vi.fn(async () => ({
        id: SRC,
        status: 'pending',
        archived: false,
        blobPath: `${ORG}/22222222-2222-4222-8222-222222222222.md`,
        fileExt: 'md',
        contentHash: null,
        activeVersionId: null,
      })),
    })
    d.download = vi.fn(async () => ({ ok: false as const, error: 'storage_unavailable' as const }))
    const result = await createKbIndexHandler(d).run({
      id: 1,
      organizationId: ORG,
      payload: { source_id: SRC },
    })
    expect(result).toMatchObject({ ok: false, error: 'storage_unavailable', retryInSeconds: 300 })
    expect(markSource).not.toHaveBeenCalled()
  })
})

describe('kb_index sem saldo no provedor (2.8r)', () => {
  const source = {
    id: SRC,
    organizationId: ORG,
    status: 'pending' as const,
    archived: false,
    blobPath: `${ORG}/22222222-2222-4222-8222-222222222222.md`,
    fileExt: 'md',
    contentHash: null,
    activeVersionId: null,
  }
  const run = (createdAt: string) => {
    const { d, markSource } = deps({
      loadSource: vi.fn(async () => source),
      beginVersion: vi.fn(async () => 'versao-1'),
    })
    d.download = vi.fn(async () => ({
      ok: true as const,
      bytes: new TextEncoder().encode(
        '# Horários\n\nAbrimos de segunda a sexta, das 8 às 18 horas.',
      ),
    }))
    d.resolveFamily = vi.fn(async () => ({ ok: true as const, family: 'openai' as const }))
    d.embed = vi.fn(async () => ({ ok: false as const, reason: 'no_credit' as const }))
    const job = { id: 1, organizationId: ORG, payload: { source_id: SRC }, attempts: 5, createdAt }
    return { result: createKbIndexHandler(d).run(job), markSource }
  }

  it('dentro do teto: devolve no_credit para a fila esperar, sem marcar o material como falho', async () => {
    const { result, markSource } = run(new Date().toISOString())
    expect(await result).toEqual({ ok: false, error: 'no_credit' })
    expect(markSource).not.toHaveBeenCalledWith(ORG, SRC, 'failed', expect.anything())
  })

  it('passadas as 6 horas: o material vira falha', async () => {
    const { result, markSource } = run(new Date(Date.now() - 7 * 3_600_000).toISOString())
    expect(await result).toEqual({ ok: true })
    expect(markSource).toHaveBeenCalledWith(ORG, SRC, 'failed', 'retries_exhausted')
  })
})
