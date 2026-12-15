// Rota de envio de arquivo (2.12c): mesma origem, clínica ativa, permissão e módulo ANTES de ler o
// corpo; teto de 20 MB; extensão pelo nome; só então o material é criado.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/knowledge/upload/route'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'a0000000-0000-4000-8000-00000000000a'
const NEW = 'd0000000-0000-4000-8000-0000000000d1'

const spies = vi.hoisted(() => ({ perm: vi.fn(), module: vi.fn(), create: vi.fn() }))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({ id: 'b0000000-0000-4000-8000-00000000000b' }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: spies.perm, hasModule: spies.module }))
vi.mock('@/lib/supabase/server', () => ({ createAuditedServerClient: async () => ({}) }))
vi.mock('@/lib/knowledge/create', () => ({ createMaterial: spies.create }))

function upload(
  file: { name: string; bytes: Uint8Array | string; type?: string } | null,
  {
    clinic = ORG,
    name = 'Folheto',
    headers = {},
  }: { clinic?: string; name?: string; headers?: Record<string, string> } = {},
) {
  const form = new FormData()
  if (file)
    form.set('file', new File([file.bytes as BlobPart], file.name, { type: file.type ?? '' }))
  form.set('name', name)
  return new Request(`http://app.test/api/knowledge/upload?clinic=${clinic}`, {
    method: 'POST',
    body: form,
    headers,
  })
}
const json = async (response: Response) => response.json()

beforeEach(() => {
  vi.resetAllMocks()
  spies.perm.mockResolvedValue({ allowed: true, scope: 'team' })
  spies.module.mockResolvedValue(true)
  spies.create.mockResolvedValue({ ok: true, id: NEW })
})

describe('POST /api/knowledge/upload', () => {
  it('cria o material: nome cortado, extensão do NOME, bytes do arquivo', async () => {
    const response = await POST(
      upload(
        { name: 'preparo.MD', bytes: '# Olá', type: 'application/pdf' },
        { name: ' Preparo ' },
      ),
    )
    expect(response.status).toBe(201)
    expect(await json(response)).toEqual({ ok: true, id: NEW })
    expect(spies.create).toHaveBeenCalledWith(expect.anything(), ORG, {
      name: 'Preparo',
      kind: 'file',
      fileName: 'preparo.MD',
      ext: 'md',
      bytes: new TextEncoder().encode('# Olá'),
    })
  })

  it('tipo mentiroso do navegador não decide: .exe com type application/pdf é recusado', async () => {
    const response = await POST(
      upload({ name: 'programa.exe', bytes: 'MZ', type: 'application/pdf' }),
    )
    expect(response.status).toBe(415)
    expect(await json(response)).toEqual({ ok: false, error: 'unsupported' })
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('Excel tem recusa própria', async () => {
    const response = await POST(upload({ name: 'tabela.xlsx', bytes: 'x' }))
    expect(response.status).toBe(415)
    expect(await json(response)).toEqual({ ok: false, error: 'excel' })
  })

  it('21 MB declarados: 413 sem ler o corpo nem criar nada', async () => {
    const response = await POST(
      upload(
        { name: 'a.pdf', bytes: 'x' },
        { headers: { 'content-length': String(22 * 1024 * 1024) } },
      ),
    )
    expect(response.status).toBe(413)
    expect(await json(response)).toEqual({ ok: false, error: 'payloadTooLarge' })
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('arquivo de 20 MB + 1 byte, dentro da folga do corpo: 413 pelo tamanho do arquivo', async () => {
    const big = new Uint8Array(20 * 1024 * 1024 + 1)
    const response = await POST(upload({ name: 'a.pdf', bytes: big }))
    expect(response.status).toBe(413)
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('tela de outra clínica: 409 e nada grava', async () => {
    const response = await POST(upload({ name: 'a.md', bytes: 'x' }, { clinic: OTHER }))
    expect(response.status).toBe(409)
    expect(await json(response)).toEqual({ ok: false, error: 'clinicChanged' })
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('sem o parâmetro da clínica: recusa', async () => {
    const request = new Request('http://app.test/api/knowledge/upload', { method: 'POST' })
    expect((await POST(request)).status).toBe(409)
  })

  it('sem agents_edit: 403 ANTES de ler o corpo', async () => {
    spies.perm.mockResolvedValue({ allowed: false, scope: null })
    const request = upload({ name: 'a.md', bytes: 'x' })
    const read = vi.spyOn(request, 'formData')
    const response = await POST(request)
    expect(response.status).toBe(403)
    expect(await json(response)).toEqual({ ok: false, error: 'forbidden' })
    expect(read).not.toHaveBeenCalled()
    expect(request.bodyUsed).toBe(false)
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('sem o módulo de IA: 403', async () => {
    spies.module.mockResolvedValue(false)
    const response = await POST(upload({ name: 'a.md', bytes: 'x' }))
    expect(response.status).toBe(403)
    expect(await json(response)).toEqual({ ok: false, error: 'moduleOff' })
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('outra origem (Sec-Fetch-Site: cross-site): 403', async () => {
    const response = await POST(
      upload({ name: 'a.md', bytes: 'x' }, { headers: { 'sec-fetch-site': 'cross-site' } }),
    )
    expect(response.status).toBe(403)
    expect(spies.create).not.toHaveBeenCalled()
  })

  it.each([
    ['curto', 'a'],
    ['vazio', '   '],
    ['longo', 'a'.repeat(121)],
  ])('nome %s: 422', async (_n, name) => {
    const response = await POST(upload({ name: 'a.md', bytes: 'x' }, { name }))
    expect(response.status).toBe(422)
    expect(await json(response)).toEqual({ ok: false, error: 'invalidName' })
    expect(spies.create).not.toHaveBeenCalled()
  })

  it('sem arquivo no formulário: 400', async () => {
    expect((await POST(upload(null))).status).toBe(400)
  })

  it('corpo que não é multipart: 400', async () => {
    const request = new Request(`http://app.test/api/knowledge/upload?clinic=${ORG}`, {
      method: 'POST',
      body: 'isto não é um formulário',
      headers: { 'content-type': 'text/plain' },
    })
    expect((await POST(request)).status).toBe(400)
  })

  it.each([
    ['pdfNoText', 422],
    ['pdfFailed', 422],
    ['storageUnavailable', 503],
    ['generic', 500],
  ])('erro "%s" de quem cria vira o status %i, sem texto cru', async (error, status) => {
    spies.create.mockResolvedValue({ ok: false, error })
    const response = await POST(upload({ name: 'a.pdf', bytes: 'x' }))
    expect(response.status).toBe(status)
    expect(await json(response)).toEqual({ ok: false, error })
  })
})
