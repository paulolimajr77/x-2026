// Download do arquivo de um material (2.12b): o caminho tem de ser da organização da linha do job,
// conferido ANTES de qualquer pedido ao Storage. Servidor de Storage falso (fetch injetado).
import { describe, expect, it, vi } from 'vitest'
import { downloadKnowledgeFile, MAX_FILE_BYTES } from '@/lib/knowledge/storage'

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const FILE = '11111111-1111-4111-8111-111111111111'
const ENV = { STORAGE_URL: 'http://storage:5000', SUPABASE_SERVICE_ROLE_KEY: 'chave-de-servico' }

const reply = (body: BodyInit | null, init?: ResponseInit) => async () => new Response(body, init)

describe('downloadKnowledgeFile', () => {
  it('baixa do bucket knowledge com a chave de serviço, sem seguir redirecionamento', async () => {
    const fetchImpl = vi.fn(reply('olá'))
    const result = await downloadKnowledgeFile(ORG, `${ORG}/${FILE}.md`, { fetchImpl, env: ENV })
    expect(result).toEqual({ ok: true, bytes: new TextEncoder().encode('olá') })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`http://storage:5000/object/knowledge/${ORG}/${FILE}.md`)
    expect(init.redirect).toBe('error')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer chave-de-servico' })
  })

  it('caminho de OUTRA clínica é recusado antes de qualquer pedido', async () => {
    const fetchImpl = vi.fn(reply('segredo'))
    const result = await downloadKnowledgeFile(ORG, `${OTHER}/${FILE}.pdf`, { fetchImpl, env: ENV })
    expect(result).toEqual({ ok: false, error: 'bad_path' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    ['sobe de pasta', `${ORG}/../${OTHER}/${FILE}.pdf`],
    ['subpasta', `${ORG}/x/${FILE}.pdf`],
    ['extensão fora da lista', `${ORG}/${FILE}.exe`],
    ['nome que não é uuid', `${ORG}/relatorio.pdf`],
    ['organização só no prefixo do texto', `${ORG}x/${FILE}.pdf`],
    ['vazio', ''],
  ])('caminho inválido (%s) é bad_path, sem pedido', async (_name, path) => {
    const fetchImpl = vi.fn(reply('x'))
    expect(await downloadKnowledgeFile(ORG, path, { fetchImpl, env: ENV })).toEqual({
      ok: false,
      error: 'bad_path',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('arquivo que não existe (404 ou 400 do Storage) é file_missing', async () => {
    for (const status of [404, 400]) {
      const fetchImpl = vi.fn(reply('{}', { status }))
      expect(
        await downloadKnowledgeFile(ORG, `${ORG}/${FILE}.txt`, { fetchImpl, env: ENV }),
      ).toEqual({ ok: false, error: 'file_missing' })
    }
  })

  it('Storage fora do ar, erro 500, rede caída ou sem STORAGE_URL é storage_unavailable', async () => {
    const path = `${ORG}/${FILE}.txt`
    const server = vi.fn(reply('x', { status: 500 }))
    expect(await downloadKnowledgeFile(ORG, path, { fetchImpl: server, env: ENV })).toEqual({
      ok: false,
      error: 'storage_unavailable',
    })
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    expect(await downloadKnowledgeFile(ORG, path, { fetchImpl: down, env: ENV })).toEqual({
      ok: false,
      error: 'storage_unavailable',
    })
    const none = vi.fn(reply('x'))
    expect(await downloadKnowledgeFile(ORG, path, { fetchImpl: none, env: {} })).toEqual({
      ok: false,
      error: 'storage_unavailable',
    })
    expect(none).not.toHaveBeenCalled()
  })

  it('arquivo acima do teto de 20 MB é recusado pelo tamanho declarado', async () => {
    const fetchImpl = vi.fn(
      reply('x', { headers: { 'content-length': String(MAX_FILE_BYTES + 1) } }),
    )
    expect(await downloadKnowledgeFile(ORG, `${ORG}/${FILE}.pdf`, { fetchImpl, env: ENV })).toEqual(
      { ok: false, error: 'file_too_big' },
    )
  })

  it('e pelo tamanho real, quando o servidor não declara', async () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1)
    const fetchImpl = vi.fn(reply(big))
    expect(await downloadKnowledgeFile(ORG, `${ORG}/${FILE}.pdf`, { fetchImpl, env: ENV })).toEqual(
      { ok: false, error: 'file_too_big' },
    )
  })
})
