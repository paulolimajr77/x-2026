// Envio de material (2.12c): corpo lido em fluxo com teto, extensão pelo NOME do arquivo (nunca pelo
// tipo que o navegador diz), nome limpo, e Storage falso para gravar e apagar.
import { describe, expect, it, vi } from 'vitest'
import {
  BODY_SLACK_BYTES,
  MAX_UPLOAD_BYTES,
  cleanFileName,
  readBodyWithLimit,
  resolveExtension,
} from '@/lib/knowledge/upload'
import { deleteKnowledgeFile, uploadKnowledgeFile } from '@/lib/knowledge/storage'

const LIMIT = MAX_UPLOAD_BYTES + BODY_SLACK_BYTES

/** Pedido com corpo em partes e, se pedido, o cabeçalho content-length declarado. */
function request(parts: Uint8Array[], headers: Record<string, string> = {}) {
  let pulled = 0
  // highWaterMark 0: o fluxo só puxa uma parte quando alguém lê (senão pré-lê uma sozinho).
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const next = parts[pulled++]
        if (next) controller.enqueue(next)
        else controller.close()
      },
    },
    { highWaterMark: 0 },
  )
  const req = new Request('http://app.test/api/knowledge/upload', {
    method: 'POST',
    body,
    headers,
    // @ts-expect-error duplex é exigido pelo Node para corpo em fluxo
    duplex: 'half',
  })
  return { req, pulledParts: () => pulled }
}

describe('readBodyWithLimit', () => {
  it('lê o corpo inteiro e o devolve como Response com o content-type original', async () => {
    const { req } = request([new TextEncoder().encode('abc'), new TextEncoder().encode('def')], {
      'content-type': 'multipart/form-data; boundary=x',
    })
    const result = await readBodyWithLimit(req, LIMIT)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(await result.body.text()).toBe('abcdef')
    expect(result.body.headers.get('content-type')).toBe('multipart/form-data; boundary=x')
  })

  it('tamanho declarado acima do teto: 413 sem ler um byte', async () => {
    const { req, pulledParts } = request([new Uint8Array(10)], {
      'content-length': String(LIMIT + 1),
    })
    expect(await readBodyWithLimit(req, LIMIT)).toEqual({ ok: false, error: 'too_big' })
    expect(pulledParts()).toBe(0)
  })

  it.each(['', '-5', '1.5', 'abc'])(
    'tamanho declarado inválido (%j): bad_length',
    async (value) => {
      const { req } = request([new Uint8Array(1)])
      const forged = new Request(req, { headers: { 'content-length': value } })
      expect(await readBodyWithLimit(forged, LIMIT)).toEqual({ ok: false, error: 'bad_length' })
    },
  )

  it('envio em partes, sem cabeçalho de tamanho: para no primeiro byte além do teto', async () => {
    const big = new Uint8Array(600)
    const { req, pulledParts } = request([big, big, big, big, big, big])
    expect(await readBodyWithLimit(req, 1000)).toEqual({ ok: false, error: 'too_big' })
    // Não leu o resto depois de passar do teto.
    expect(pulledParts()).toBeLessThanOrEqual(3)
  })

  it('cabeçalho que mente para baixo (corpo maior que o declarado): too_big', async () => {
    const big = new Uint8Array(600)
    const { req } = request([big, big], { 'content-length': '700' })
    expect(await readBodyWithLimit(req, 5000)).toEqual({ ok: false, error: 'too_big' })
  })
})

describe('resolveExtension', () => {
  it.each([
    ['preparo.md', 'md'],
    ['PRECOS.CSV', 'csv'],
    ['Folheto da clínica.PDF', 'pdf'],
    ['notas.txt', 'txt'],
  ])('%s é %s', (name, ext) => {
    expect(resolveExtension(name)).toEqual({ ext })
  })

  it('Excel tem recusa própria (exportar como CSV)', () => {
    expect(resolveExtension('tabela.xlsx')).toEqual({ error: 'excel' })
    expect(resolveExtension('tabela.XLS')).toEqual({ error: 'excel' })
  })

  it.each(['programa.exe', 'foto.png', 'semextensao', 'arquivo.pdf.exe', '', '.', 'x.docx'])(
    'tipo que não lê (%j) é unsupported',
    (name) => {
      expect(resolveExtension(name)).toEqual({ error: 'unsupported' })
    },
  )
})

describe('cleanFileName', () => {
  it('fica só com o último pedaço (sem caminho) e corta em 255 caracteres', () => {
    expect(cleanFileName('C:\\Users\\x\\preparo.md')).toBe('preparo.md')
    expect(cleanFileName('../../etc/passwd.txt')).toBe('passwd.txt')
    expect([...cleanFileName(`${'a'.repeat(300)}.md`)]).toHaveLength(255)
  })
  it('não parte um emoji ao meio', () => {
    expect([...cleanFileName(`${'😀'.repeat(300)}.md`)]).toHaveLength(255)
  })
})

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const FILE = '11111111-1111-4111-8111-111111111111'
const ENV = { STORAGE_URL: 'http://storage:5000', SUPABASE_SERVICE_ROLE_KEY: 'chave-de-servico' }
const reply = (body: BodyInit | null, init?: ResponseInit) => async () => new Response(body, init)

describe('uploadKnowledgeFile / deleteKnowledgeFile', () => {
  it('grava no bucket knowledge, com o tipo pela extensão, sem sobrescrever e sem seguir redirecionamento', async () => {
    const fetchImpl = vi.fn(reply('{}', { status: 200 }))
    const bytes = new TextEncoder().encode('# Olá')
    const result = await uploadKnowledgeFile(ORG, `${ORG}/${FILE}.md`, bytes, 'md', {
      fetchImpl,
      env: ENV,
    })
    expect(result).toEqual({ ok: true })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`http://storage:5000/object/knowledge/${ORG}/${FILE}.md`)
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer chave-de-servico',
      'content-type': 'text/markdown',
      'x-upsert': 'false',
    })
    expect(init.body).toBe(bytes)
  })

  it.each([
    ['pdf', 'application/pdf'],
    ['csv', 'text/csv'],
    ['txt', 'text/plain'],
  ] as const)('o tipo de %s é %s', async (ext, mime) => {
    const fetchImpl = vi.fn(reply('{}'))
    await uploadKnowledgeFile(ORG, `${ORG}/${FILE}.${ext}`, new Uint8Array(1), ext, {
      fetchImpl,
      env: ENV,
    })
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.headers).toMatchObject({ 'content-type': mime })
  })

  it('caminho de OUTRA clínica nem chega ao Storage (envio e exclusão)', async () => {
    const fetchImpl = vi.fn(reply('{}'))
    expect(
      await uploadKnowledgeFile(ORG, `${OTHER}/${FILE}.md`, new Uint8Array(1), 'md', {
        fetchImpl,
        env: ENV,
      }),
    ).toEqual({ ok: false, error: 'bad_path' })
    expect(await deleteKnowledgeFile(ORG, `${OTHER}/${FILE}.md`, { fetchImpl, env: ENV })).toBe(
      false,
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('Storage fora do ar ou recusa: storage_unavailable, nunca exceção', async () => {
    const bad = vi.fn(reply('x', { status: 500 }))
    expect(
      await uploadKnowledgeFile(ORG, `${ORG}/${FILE}.md`, new Uint8Array(1), 'md', {
        fetchImpl: bad,
        env: ENV,
      }),
    ).toEqual({ ok: false, error: 'storage_unavailable' })
    const down = vi.fn(async () => {
      throw new Error('rede')
    })
    expect(
      await uploadKnowledgeFile(ORG, `${ORG}/${FILE}.md`, new Uint8Array(1), 'md', {
        fetchImpl: down,
        env: ENV,
      }),
    ).toEqual({ ok: false, error: 'storage_unavailable' })
    expect(
      await uploadKnowledgeFile(ORG, `${ORG}/${FILE}.md`, new Uint8Array(1), 'md', {
        fetchImpl: bad,
        env: {},
      }),
    ).toEqual({ ok: false, error: 'storage_unavailable' })
  })

  it('apaga com DELETE; arquivo que já não existe conta como apagado; erro devolve false', async () => {
    const ok = vi.fn(reply('{}'))
    expect(await deleteKnowledgeFile(ORG, `${ORG}/${FILE}.md`, { fetchImpl: ok, env: ENV })).toBe(
      true,
    )
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`http://storage:5000/object/knowledge/${ORG}/${FILE}.md`)
    expect(init.method).toBe('DELETE')
    expect(init.redirect).toBe('error')
    const gone = vi.fn(reply('{}', { status: 404 }))
    expect(await deleteKnowledgeFile(ORG, `${ORG}/${FILE}.md`, { fetchImpl: gone, env: ENV })).toBe(
      true,
    )
    const boom = vi.fn(reply('x', { status: 500 }))
    expect(await deleteKnowledgeFile(ORG, `${ORG}/${FILE}.md`, { fetchImpl: boom, env: ENV })).toBe(
      false,
    )
  })
})
