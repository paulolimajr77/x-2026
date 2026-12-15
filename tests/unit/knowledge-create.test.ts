// Criar um material (2.12c), na ordem do Deskcomm: arquivo no Storage → extração só para recusar na
// hora → fonte no banco. Falha em qualquer passo apaga o arquivo que acabou de subir.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMaterial } from '@/lib/knowledge/create'
import { ExtractError } from '@/lib/knowledge/extract'
import { MAX_UPLOAD_BYTES } from '@/lib/knowledge/upload'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const NEW_ID = '11111111-1111-4111-8111-111111111111'
const SOURCE = 'c0000000-0000-4000-8000-000000000001'

const spies = vi.hoisted(() => ({ logError: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: spies.logError }))

const deps = () => ({
  upload: vi.fn(async () => ({ ok: true as const })),
  remove: vi.fn(async () => true),
  extract: vi.fn(async () => 'texto'),
  newId: () => NEW_ID,
})
const dbWith = (result: {
  data: string | null
  error: { code?: string; message: string } | null
}) => ({ rpc: vi.fn(async () => result) }) as never

const input = (over: Partial<Parameters<typeof createMaterial>[2]> = {}) => ({
  name: 'Preços',
  kind: 'file' as const,
  fileName: 'precos.csv',
  ext: 'csv' as const,
  bytes: new TextEncoder().encode('a,b\n1,2'),
  ...over,
})

beforeEach(() => vi.clearAllMocks())

describe('createMaterial', () => {
  it('sobe o arquivo na pasta da clínica, extrai e só então cria a fonte', async () => {
    const d = deps()
    const db = dbWith({ data: SOURCE, error: null })
    const result = await createMaterial(db, ORG, input(), d)
    expect(result).toEqual({ ok: true, id: SOURCE })
    const path = `${ORG}/${NEW_ID}.csv`
    expect(d.upload).toHaveBeenCalledWith(ORG, path, expect.any(Uint8Array), 'csv')
    expect(d.extract).toHaveBeenCalledWith(expect.any(Uint8Array), 'csv')
    expect((db as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith(
      'create_knowledge_source',
      {
        p_org: ORG,
        p_name: 'Preços',
        p_kind: 'file',
        p_file_name: 'precos.csv',
        p_file_ext: 'csv',
        p_file_size: 7,
        p_blob_path: path,
      },
    )
    expect(d.remove).not.toHaveBeenCalled()
  })

  it('texto colado: kind text, .md e sem nome de arquivo', async () => {
    const d = deps()
    const db = dbWith({ data: SOURCE, error: null })
    await createMaterial(db, ORG, input({ kind: 'text', fileName: null, ext: 'md' }), d)
    expect((db as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith(
      'create_knowledge_source',
      expect.objectContaining({ p_kind: 'text', p_file_name: null, p_file_ext: 'md' }),
    )
  })

  it('arquivo de 0 bytes: recusa sem subir nada', async () => {
    const d = deps()
    const db = dbWith({ data: SOURCE, error: null })
    expect(await createMaterial(db, ORG, input({ bytes: new Uint8Array(0) }), d)).toEqual({
      ok: false,
      error: 'fileEmpty',
    })
    expect(d.upload).not.toHaveBeenCalled()
  })

  it('21 MB: recusa sem subir nada', async () => {
    const d = deps()
    const result = await createMaterial(
      dbWith({ data: SOURCE, error: null }),
      ORG,
      input({ bytes: new Uint8Array(MAX_UPLOAD_BYTES + 1) }),
      d,
    )
    expect(result).toEqual({ ok: false, error: 'payloadTooLarge' })
    expect(d.upload).not.toHaveBeenCalled()
  })

  it('Storage fora do ar: erro claro, nenhuma fonte criada', async () => {
    const d = deps()
    d.upload.mockResolvedValue({ ok: false as never })
    const db = dbWith({ data: SOURCE, error: null })
    expect(await createMaterial(db, ORG, input(), d)).toEqual({
      ok: false,
      error: 'storageUnavailable',
    })
    expect((db as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
    expect(d.remove).not.toHaveBeenCalled()
  })

  it.each([
    ['pdf_sem_texto', 'pdfNoText'],
    ['pdf_failed', 'pdfFailed'],
    ['file_not_text', 'notText'],
    ['file_empty', 'fileEmpty'],
    ['file_too_big', 'fileTooBig'],
    ['csv_invalid', 'csvInvalid'],
    ['csv_too_many_rows', 'csvTooMany'],
  ] as const)('extração recusa (%s): apaga o arquivo e não cria a fonte', async (code, key) => {
    const d = deps()
    d.extract.mockRejectedValue(new ExtractError(code))
    const db = dbWith({ data: SOURCE, error: null })
    expect(await createMaterial(db, ORG, input({ ext: 'pdf' }), d)).toEqual({
      ok: false,
      error: key,
    })
    expect(d.remove).toHaveBeenCalledWith(ORG, `${ORG}/${NEW_ID}.pdf`)
    expect((db as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  })

  it('extração com erro que não é de conteúdo: apaga, registra e diz "generic"', async () => {
    const d = deps()
    d.extract.mockRejectedValue(new Error('boom'))
    expect(await createMaterial(dbWith({ data: SOURCE, error: null }), ORG, input(), d)).toEqual({
      ok: false,
      error: 'generic',
    })
    expect(d.remove).toHaveBeenCalledTimes(1)
    expect(spies.logError).toHaveBeenCalled()
  })

  it('a criação da fonte falha: apaga o arquivo (sem linha fantasma na lista)', async () => {
    const d = deps()
    const db = dbWith({ data: null, error: { code: '22023', message: 'module_off' } })
    expect(await createMaterial(db, ORG, input(), d)).toEqual({ ok: false, error: 'moduleOff' })
    expect(d.remove).toHaveBeenCalledWith(ORG, `${ORG}/${NEW_ID}.csv`)
  })

  it('apagar o arquivo falha também: o erro da tela continua o mesmo e o órfão vai para o log', async () => {
    const d = deps()
    d.remove.mockResolvedValue(false)
    const db = dbWith({ data: null, error: { code: '42501', message: 'forbidden' } })
    expect(await createMaterial(db, ORG, input(), d)).toEqual({ ok: false, error: 'forbidden' })
    expect(spies.logError).toHaveBeenCalledWith(
      expect.stringContaining('órfão'),
      expect.objectContaining({ orgId: ORG }),
    )
  })

  it('"Para a tela" nunca leva o texto cru do banco nem do leitor', async () => {
    const d = deps()
    const db = dbWith({ data: null, error: { code: 'XX000', message: 'detalhe interno do banco' } })
    const result = await createMaterial(db, ORG, input(), d)
    expect(JSON.stringify(result)).not.toContain('detalhe interno')
  })

  it('executável renomeado para .pdf (extração de verdade): recusado e arquivo apagado', async () => {
    const d = deps()
    const real = { ...d, extract: undefined }
    const db = dbWith({ data: SOURCE, error: null })
    const result = await createMaterial(
      db,
      ORG,
      input({ ext: 'pdf', bytes: new TextEncoder().encode('MZ\x90\x00\x03 isto não é um PDF') }),
      real,
    )
    expect(result).toEqual({ ok: false, error: 'pdfFailed' })
    expect(d.remove).toHaveBeenCalledTimes(1)
    expect((db as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  })

  it('texto de verdade em .md passa pela extração de verdade', async () => {
    const d = deps()
    const real = { ...d, extract: undefined }
    const result = await createMaterial(
      dbWith({ data: SOURCE, error: null }),
      ORG,
      input({ ext: 'md', kind: 'text', fileName: null, bytes: new TextEncoder().encode('# Olá') }),
      real,
    )
    expect(result).toEqual({ ok: true, id: SOURCE })
  })
})
