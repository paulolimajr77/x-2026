// readSource (2.12b). Porte de lib/agent-engine/agent/ler-documento.test.ts do Deskcomm
// (c2b741e570): abre UM material pelo id, com desfechos de ensino e corte declarado. A prova central
// do modo direto — "uma chave só" — é o último bloco: nada aqui chama embedding.
import { describe, expect, it, vi } from 'vitest'
import { readSource, READ_LIMIT_CHARS } from '@/lib/knowledge/read'
import { sourceRow, sourcesDb } from './helpers/knowledge-db'

const embedSpy = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('o modo direto não pode chamar embedding')
  }),
)
vi.mock('@/lib/knowledge/embed', () => ({ embedText: embedSpy, embedTexts: embedSpy }))

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const ID = '11111111-1111-4111-8111-111111111111'
const bytesOf = (text: string) => new TextEncoder().encode(text)

const download = (text: string) => vi.fn(async () => ({ ok: true as const, bytes: bytesOf(text) }))

describe('readSource', () => {
  it('abre o texto do material pelo id, só da organização do turno', async () => {
    const { client, filters } = sourcesDb([sourceRow({ id: ID, name: 'Preços' })])
    const result = await readSource(
      client,
      { organizationId: ORG, sourceId: ID },
      {
        download: download('Limpeza: 80 euros'),
      },
    )
    expect(result).toEqual({
      ok: true,
      sourceId: ID,
      name: 'Preços',
      content: 'Limpeza: 80 euros',
      truncated: false,
      note: null,
    })
    expect(filters[0]).toMatchObject({ organization_id: ORG, id: ID })
  })

  it('id de outra clínica é MISS, não vazamento (e nem tenta baixar)', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID, organization_id: OTHER })])
    const dl = download('segredo')
    const result = await readSource(client, { organizationId: ORG, sourceId: ID }, { download: dl })
    expect(result).toMatchObject({ ok: false, error: { code: 'source_not_found' } })
    expect(dl).not.toHaveBeenCalled()
  })

  it('id vazio, que não é uuid ou arquivado vira source_not_found', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID, status: 'archived' })])
    for (const sourceId of ['', '  ', 'nao-e-uuid', ID]) {
      expect(
        await readSource(client, { organizationId: ORG, sourceId }, { download: download('x') }),
      ).toMatchObject({
        ok: false,
        error: { code: 'source_not_found' },
      })
    }
  })

  it('material fora da lista do agente é source_not_found', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID })])
    const result = await readSource(
      client,
      { organizationId: ORG, sourceId: ID, allowedIds: ['22222222-2222-4222-8222-222222222222'] },
      { download: download('x') },
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'source_not_found' } })
  })

  it('material que ainda não está pronto não é lido', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID, status: 'indexing' })])
    const result = await readSource(
      client,
      { organizationId: ORG, sourceId: ID },
      { download: download('x') },
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'source_not_ready' } })
  })

  it('texto acima do teto volta cortado, com o corte declarado', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID })])
    const result = await readSource(
      client,
      { organizationId: ORG, sourceId: ID },
      {
        download: download('a'.repeat(READ_LIMIT_CHARS + 500)),
      },
    )
    expect(result.ok && result.content.length).toBe(READ_LIMIT_CHARS)
    expect(result.ok && result.truncated).toBe(true)
    expect(result.ok && result.note).toMatch(/restante não foi lido/)
  })

  it('arquivo sem texto legível é source_empty e diz o motivo', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID, file_ext: 'csv' })])
    const result = await readSource(
      client,
      { organizationId: ORG, sourceId: ID },
      {
        download: download('a,b\n'),
      },
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'source_empty' } })
  })

  it('falha do Storage ou do banco vira internal_error, nunca exceção', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID })])
    const dl = vi.fn(async () => ({ ok: false as const, error: 'storage_unavailable' as const }))
    expect(
      await readSource(client, { organizationId: ORG, sourceId: ID }, { download: dl }),
    ).toMatchObject({
      ok: false,
      error: { code: 'internal_error' },
    })
    const broken = sourcesDb([], { error: true })
    expect(
      await readSource(
        broken.client,
        { organizationId: ORG, sourceId: ID },
        { download: download('x') },
      ),
    ).toMatchObject({ ok: false, error: { code: 'internal_error' } })
  })

  it('uma chave só: ler não chama embedding', async () => {
    const { client } = sourcesDb([sourceRow({ id: ID })])
    await readSource(client, { organizationId: ORG, sourceId: ID }, { download: download('oi') })
    expect(embedSpy).not.toHaveBeenCalled()
  })
})
