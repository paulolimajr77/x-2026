// Ações de Conhecimento (2.12c): clínica ativa, permissão e módulo antes de tudo; o que vai para o
// banco e para o Storage; erro do banco vira chave; "Testar busca" sem gravar telemetria.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as actions from '@/lib/knowledge/actions'
import { resetSearchLimits } from '@/lib/knowledge/search-test'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const ID = 'c0000000-0000-4000-8000-000000000001'
const NEW = 'd0000000-0000-4000-8000-0000000000d1'

const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
  perm: vi.fn(),
  module: vi.fn(),
  create: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  download: vi.fn(),
  embed: vi.fn(),
  logError: vi.fn(),
  user: vi.fn(),
}))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({
    id: 'b0000000-0000-4000-8000-00000000000b',
    locale: 'pt-PT',
    timezone: 'Europe/Lisbon',
  }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: spies.perm, hasModule: spies.module }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    rpc: spies.rpc,
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: spies.maybeSingle }) }) }),
    }),
  }),
  getSessionUser: spies.user,
}))
vi.mock('@/lib/supabase/ai-meter', () => ({ embedQuestionAsServer: spies.embed }))
vi.mock('@/lib/knowledge/create', () => ({ createMaterial: spies.create }))
vi.mock('@/lib/knowledge/storage', () => ({
  uploadKnowledgeFile: spies.upload,
  deleteKnowledgeFile: spies.remove,
  downloadKnowledgeFile: spies.download,
}))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.logError }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  resetSearchLimits()
  spies.perm.mockResolvedValue({ allowed: true, scope: 'team' })
  spies.module.mockResolvedValue(true)
  spies.rpc.mockResolvedValue({ data: null, error: null })
  spies.upload.mockResolvedValue({ ok: true })
  spies.remove.mockResolvedValue(true)
  spies.user.mockResolvedValue({ id: 'u1' })
})

describe('portões de todas as ações', () => {
  const calls: [string, () => Promise<{ ok: boolean; error?: string }>][] = [
    ['createTextMaterial', () => actions.createTextMaterial(OTHER, { name: 'Preços', text: 'x' })],
    ['saveTextMaterial', () => actions.saveTextMaterial(OTHER, ID, { text: 'x' }, 'ts')],
    ['readTextMaterial', () => actions.readTextMaterial(OTHER, ID)],
    ['renameMaterial', () => actions.renameMaterial(OTHER, ID, 'Novo')],
    ['archiveMaterial', () => actions.archiveMaterial(OTHER, ID)],
    ['restoreMaterial', () => actions.restoreMaterial(OTHER, ID)],
    ['reindexMaterial', () => actions.reindexMaterial(OTHER, ID)],
    ['listMaterialChunks', () => actions.listMaterialChunks(OTHER, ID)],
    ['loadKnowledge', () => actions.loadKnowledge(OTHER, false)],
    ['testKnowledgeSearch', () => actions.testKnowledgeSearch(OTHER, 'onde estacionar?')],
  ]

  it.each(calls)('%s: tela de OUTRA clínica não grava nada', async (_name, call) => {
    expect(await call()).toEqual({ ok: false, error: 'clinicChanged' })
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.upload).not.toHaveBeenCalled()
    expect(spies.create).not.toHaveBeenCalled()
  })

  const mine: [string, () => Promise<{ ok: boolean; error?: string }>, boolean][] = [
    [
      'createTextMaterial',
      () => actions.createTextMaterial(ORG, { name: 'Preços', text: 'x' }),
      true,
    ],
    ['saveTextMaterial', () => actions.saveTextMaterial(ORG, ID, { text: 'x' }, 'ts'), true],
    ['readTextMaterial', () => actions.readTextMaterial(ORG, ID), true],
    ['renameMaterial', () => actions.renameMaterial(ORG, ID, 'Novo'), true],
    ['archiveMaterial', () => actions.archiveMaterial(ORG, ID), true],
    ['restoreMaterial', () => actions.restoreMaterial(ORG, ID), true],
    ['reindexMaterial', () => actions.reindexMaterial(ORG, ID), true],
    ['listMaterialChunks', () => actions.listMaterialChunks(ORG, ID), false],
    ['loadKnowledge', () => actions.loadKnowledge(ORG, false), false],
    ['testKnowledgeSearch', () => actions.testKnowledgeSearch(ORG, 'onde estacionar?'), false],
  ]

  it.each(mine)(
    '%s: sem a permissão certa é "forbidden", sem tocar em nada',
    async (_n, call, edit) => {
      spies.perm.mockImplementation(async (key: string) => ({
        // Quem só VÊ: agents_view sim, agents_edit não.
        allowed:
          !edit || key !== 'ai_channels.agents_edit' ? key === 'ai_channels.agents_view' : false,
        scope: 'team',
      }))
      if (edit) {
        expect(await call()).toEqual({ ok: false, error: 'forbidden' })
      } else {
        spies.perm.mockResolvedValue({ allowed: false, scope: null })
        expect(await call()).toEqual({ ok: false, error: 'forbidden' })
      }
      expect(spies.rpc).not.toHaveBeenCalled()
      expect(spies.upload).not.toHaveBeenCalled()
      expect(spies.create).not.toHaveBeenCalled()
    },
  )

  it.each(mine)('%s: sem o módulo de IA é "moduleOff"', async (_n, call) => {
    spies.module.mockResolvedValue(false)
    expect(await call()).toEqual({ ok: false, error: 'moduleOff' })
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.upload).not.toHaveBeenCalled()
  })
})

describe('texto colado', () => {
  it('cria como .md pelo caminho comum, com o nome cortado nas pontas', async () => {
    spies.create.mockResolvedValue({ ok: true, id: NEW })
    expect(await actions.createTextMaterial(ORG, { name: '  Preços ', text: 'Olá' })).toEqual({
      ok: true,
      id: NEW,
    })
    expect(spies.create).toHaveBeenCalledWith(expect.anything(), ORG, {
      name: 'Preços',
      kind: 'text',
      fileName: null,
      ext: 'md',
      bytes: new TextEncoder().encode('Olá'),
    })
  })

  it.each([
    [{ name: 'a', text: 'x' }, 'invalidName'],
    [{ name: 'Preços', text: '   ' }, 'invalidText'],
    [{ name: 'Preços', text: 'a'.repeat(50_001) }, 'invalidText'],
  ])('entrada inválida %#: recusa antes de gravar', async (values, error) => {
    expect(await actions.createTextMaterial(ORG, values)).toEqual({ ok: false, error })
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('repassa o erro de quem cria (ex.: Storage fora do ar)', async () => {
    spies.create.mockResolvedValue({ ok: false, error: 'storageUnavailable' })
    expect(await actions.createTextMaterial(ORG, { name: 'Preços', text: 'x' })).toEqual({
      ok: false,
      error: 'storageUnavailable',
    })
  })
})

describe('guardar o texto editado', () => {
  const OLD = `${ORG}/aaaaaaaa-1111-4111-8111-111111111111.md`

  it('grava o novo .md, chama update_knowledge_text com o carimbo e apaga o antigo', async () => {
    spies.rpc.mockResolvedValue({ data: OLD, error: null })
    expect(await actions.saveTextMaterial(ORG, ID, { text: 'Novo texto' }, 'carimbo')).toEqual({
      ok: true,
    })
    const [, path, bytes, ext] = spies.upload.mock.calls[0]
    expect(path).toMatch(new RegExp(`^${ORG}/[0-9a-f-]{36}\\.md$`))
    expect(ext).toBe('md')
    expect(spies.rpc).toHaveBeenCalledWith('update_knowledge_text', {
      p_org: ORG,
      p_id: ID,
      p_blob_path: path,
      p_file_size: (bytes as Uint8Array).length,
      p_seen: 'carimbo',
    })
    expect(spies.remove).toHaveBeenCalledWith(ORG, OLD)
  })

  it('outra pessoa editou antes (version_changed): apaga o arquivo NOVO e avisa', async () => {
    spies.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'version_changed' },
    })
    expect(await actions.saveTextMaterial(ORG, ID, { text: 'Meu texto' }, 'velho')).toEqual({
      ok: false,
      error: 'versionChanged',
    })
    expect(spies.remove).toHaveBeenCalledWith(ORG, spies.upload.mock.calls[0][1])
  })

  it('falha ao apagar o antigo vai para o log, nunca para a tela', async () => {
    spies.rpc.mockResolvedValue({ data: OLD, error: null })
    spies.remove.mockResolvedValue(false)
    expect(await actions.saveTextMaterial(ORG, ID, { text: 'x' }, 'ts')).toEqual({ ok: true })
    expect(spies.logError).toHaveBeenCalled()
  })

  it('Storage fora do ar: não chama o banco', async () => {
    spies.upload.mockResolvedValue({ ok: false, error: 'storage_unavailable' })
    expect(await actions.saveTextMaterial(ORG, ID, { text: 'x' }, 'ts')).toEqual({
      ok: false,
      error: 'storageUnavailable',
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('texto só com espaços não chega ao Storage', async () => {
    expect(await actions.saveTextMaterial(ORG, ID, { text: '  ' }, 'ts')).toEqual({
      ok: false,
      error: 'invalidText',
    })
    expect(spies.upload).not.toHaveBeenCalled()
  })
})

describe('ler o texto para editar', () => {
  it('devolve o texto do .md e o carimbo da linha', async () => {
    spies.maybeSingle.mockResolvedValue({
      data: {
        name: 'Preços',
        kind: 'text',
        blob_path: `${ORG}/aaaaaaaa-1111-4111-8111-111111111111.md`,
        updated_at: '2026-12-12T09:10:00Z',
        archived_at: null,
      },
      error: null,
    })
    spies.download.mockResolvedValue({ ok: true, bytes: new TextEncoder().encode('Olá') })
    expect(await actions.readTextMaterial(ORG, ID)).toEqual({
      ok: true,
      name: 'Preços',
      text: 'Olá',
      seen: '2026-12-12T09:10:00Z',
    })
  })

  it('arquivo (não texto colado) não se edita aqui', async () => {
    spies.maybeSingle.mockResolvedValue({
      data: { name: 'x', kind: 'file', blob_path: 'p', updated_at: 't', archived_at: null },
      error: null,
    })
    expect(await actions.readTextMaterial(ORG, ID)).toEqual({ ok: false, error: 'notText' })
    expect(spies.download).not.toHaveBeenCalled()
  })

  it('material que a RLS não mostra (outra clínica) é "notFound"', async () => {
    spies.maybeSingle.mockResolvedValue({ data: null, error: null })
    expect(await actions.readTextMaterial(ORG, ID)).toEqual({ ok: false, error: 'notFound' })
  })
})

describe('arquivar, restaurar, tentar de novo, renomear', () => {
  it.each([
    ['archiveMaterial', 'archive_knowledge_source', () => actions.archiveMaterial(ORG, ID)],
    ['restoreMaterial', 'restore_knowledge_source', () => actions.restoreMaterial(ORG, ID)],
    ['reindexMaterial', 'reindex_knowledge_source', () => actions.reindexMaterial(ORG, ID)],
  ])('%s chama %s com a clínica ativa', async (_n, fn, call) => {
    expect(await call()).toEqual({ ok: true })
    expect(spies.rpc).toHaveBeenCalledWith(fn, { p_org: ORG, p_id: ID })
  })

  it('renomear corta as pontas e valida', async () => {
    expect(await actions.renameMaterial(ORG, ID, '  Novo nome ')).toEqual({ ok: true })
    expect(spies.rpc).toHaveBeenCalledWith('rename_knowledge_source', {
      p_org: ORG,
      p_id: ID,
      p_name: 'Novo nome',
    })
    expect(await actions.renameMaterial(ORG, ID, 'x')).toEqual({ ok: false, error: 'invalidName' })
  })

  it('id que não é uuid não chega ao banco', async () => {
    expect(await actions.archiveMaterial(ORG, 'nao-uuid')).toEqual({ ok: false, error: 'generic' })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    [{ code: '42501', message: 'permission denied' }, 'forbidden'],
    [{ code: 'P0001', message: 'source_archived' }, 'sourceArchived'],
    [{ code: 'P0001', message: 'not_found' }, 'notFound'],
    [{ code: '22023', message: 'module_off' }, 'moduleOff'],
  ])('erro do banco %j vira "%s"', async (error, key) => {
    spies.rpc.mockResolvedValue({ data: null, error })
    expect(await actions.reindexMaterial(ORG, ID)).toEqual({ ok: false, error: key })
  })

  it('erro desconhecido do banco vira "generic" e o texto cru só vai para o log', async () => {
    spies.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'segredo interno' },
    })
    const result = await actions.archiveMaterial(ORG, ID)
    expect(result).toEqual({ ok: false, error: 'generic' })
    expect(JSON.stringify(result)).not.toContain('segredo')
    expect(spies.logError).toHaveBeenCalled()
  })
})

describe('Testar busca', () => {
  const rows = [
    { source_id: 's1', source_name: 'Perguntas', content: 'Há um parque', score: 0.82 },
    { source_id: 's2', source_name: 'Folheto', content: 'Atende desde 2019', score: 0.5 },
    { source_id: 's3', source_name: 'Fraco', content: 'Nada a ver', score: 0.2 },
  ]

  it('mostra só o que o agente acharia (≥ 0,40), com a faixa, e não grava telemetria', async () => {
    spies.embed.mockResolvedValue({ ok: true, embedding: [0.1, 0.2], model: 'm' })
    spies.rpc.mockResolvedValue({ data: rows, error: null })
    const result = await actions.testKnowledgeSearch(ORG, ' onde estacionar? ')
    expect(result).toEqual({
      ok: true,
      hits: [
        {
          sourceId: 's1',
          sourceName: 'Perguntas',
          content: 'Há um parque',
          score: 0.82,
          band: 'high',
        },
        {
          sourceId: 's2',
          sourceName: 'Folheto',
          content: 'Atende desde 2019',
          score: 0.5,
          band: 'medium',
        },
      ],
    })
    expect(spies.embed).toHaveBeenCalledWith(ORG, 'onde estacionar?')
    expect(spies.rpc).toHaveBeenCalledTimes(1)
    expect(spies.rpc).toHaveBeenCalledWith('knowledge_test_match', {
      p_org: ORG,
      p_embedding: '[0.1,0.2]',
      p_k: 5,
      p_model: 'm',
    })
  })

  it('nada indexado ainda: resposta vazia, sem consultar o banco', async () => {
    spies.embed.mockResolvedValue({ ok: false, reason: 'unpinned' })
    expect(await actions.testKnowledgeSearch(ORG, 'onde estacionar?')).toEqual({
      ok: true,
      hits: [],
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['no_key', 'noKey'],
    ['module_off', 'moduleOff'],
    ['budget', 'aiBudget'],
    ['failed', 'searchFailed'],
    ['invalid', 'searchFailed'],
  ])('embedding recusado (%s) vira "%s"', async (reason, key) => {
    spies.embed.mockResolvedValue({ ok: false, reason })
    expect(await actions.testKnowledgeSearch(ORG, 'onde estacionar?')).toEqual({
      ok: false,
      error: key,
    })
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('pergunta curta ou longa demais não gasta embedding', async () => {
    expect(await actions.testKnowledgeSearch(ORG, 'a')).toEqual({
      ok: false,
      error: 'invalidQuestion',
    })
    expect(await actions.testKnowledgeSearch(ORG, 'a'.repeat(1001))).toEqual({
      ok: false,
      error: 'invalidQuestion',
    })
    expect(spies.embed).not.toHaveBeenCalled()
  })

  it('13.ª busca no minuto da mesma pessoa: rateLimited, sem embedding', async () => {
    spies.embed.mockResolvedValue({ ok: true, embedding: [1], model: 'm' })
    spies.rpc.mockResolvedValue({ data: [], error: null })
    for (let i = 0; i < 12; i++) {
      expect((await actions.testKnowledgeSearch(ORG, 'onde estacionar?')).ok).toBe(true)
    }
    spies.embed.mockClear()
    expect(await actions.testKnowledgeSearch(ORG, 'onde estacionar?')).toEqual({
      ok: false,
      error: 'rateLimited',
    })
    expect(spies.embed).not.toHaveBeenCalled()
  })
})
