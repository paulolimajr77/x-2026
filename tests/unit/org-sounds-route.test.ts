// 2.4n PR B: a rota do som da clínica. GET entrega o arquivo a quem é da clínica; POST e DELETE só a
// quem tem clinic_settings.hours_edit, com a clínica da sessão (nunca a do pedido), o tipo conferido
// pelos bytes e o caminho montado no servidor. Storage e banco falsos.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ORG = 'a6510000-0000-4000-8000-00000000000a'
const OLD = `${ORG}/11111111-1111-4111-8111-111111111111.ogg`

const spies = vi.hoisted(() => ({
  getUser: vi.fn(),
  org: vi.fn(),
  read: vi.fn(),
  eq: vi.fn(),
  perm: vi.fn(),
  rpc: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  write: vi.fn(),
}))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: spies.org }))
vi.mock('@/lib/tenancy/write-org', () => ({ getOrgForWrite: spies.write }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: spies.getUser },
    from: () => ({
      select: () => ({
        eq: (column: string, value: string) => {
          spies.eq(column, value)
          return { maybeSingle: spies.read }
        },
      }),
    }),
  }),
  createAuditedServerClient: async () => ({ rpc: spies.rpc }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: spies.perm }))
vi.mock('@/lib/storage/objects', () => ({
  uploadObject: spies.upload,
  downloadObject: spies.download,
  deleteObject: spies.remove,
}))

import { DELETE, GET, POST } from '@/app/api/v1/settings/sounds/[kind]/route'

const ctx = (kind = 'handoff') => ({ params: Promise.resolve({ kind }) })
const MP3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, ...new Array(60).fill(1)])
const url = (query = '') => `https://c.pt/api/v1/settings/sounds/handoff${query}`
const post = (
  file: { name: string; bytes: Uint8Array } | null,
  {
    headers = {},
    query = `?org=${ORG}`,
  }: { headers?: Record<string, string>; query?: string } = {},
) => {
  const form = new FormData()
  if (file) form.set('file', new File([file.bytes as BlobPart], file.name))
  return POST(new Request(url(query), { method: 'POST', body: form, headers }), ctx())
}
const del = (headers: Record<string, string> = {}, query = `?org=${ORG}`) =>
  DELETE(new Request(url(query), { method: 'DELETE', headers }), ctx())

beforeEach(() => {
  vi.resetAllMocks()
  spies.getUser.mockResolvedValue({ data: { user: { id: 'eu' } }, error: null })
  spies.org.mockResolvedValue({ id: ORG })
  spies.write.mockResolvedValue({ org: { id: ORG }, refusal: null })
  spies.perm.mockResolvedValue({ allowed: true, scope: 'team' })
  spies.read.mockResolvedValue({ data: { notice_sound_path: OLD }, error: null })
  spies.rpc.mockResolvedValue({ data: OLD, error: null })
  spies.upload.mockResolvedValue(true)
  spies.remove.mockResolvedValue(true)
  spies.download.mockResolvedValue({ ok: true, bytes: MP3 })
})

describe('GET: entrega o som da clínica', () => {
  it('devolve os bytes com o tipo do arquivo, sem adivinhação do navegador e só para a sessão', async () => {
    const res = await GET(new Request(url()), ctx())
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/ogg')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toMatch(/^private/)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(MP3)
    // A clínica vem da sessão e o caminho é conferido de novo antes de ir ao Storage.
    expect(spies.eq).toHaveBeenCalledWith('organization_id', ORG)
    expect(spies.download).toHaveBeenCalledWith('org-sounds', OLD, expect.any(Number))
  })
  it('sem sessão 401; outra origem 403; aba de outra clínica 409; tipo de som desconhecido 404', async () => {
    spies.getUser.mockResolvedValue({ data: { user: null }, error: new Error('x') })
    expect((await GET(new Request(url()), ctx())).status).toBe(401)
    spies.getUser.mockResolvedValue({ data: { user: { id: 'eu' } }, error: null })
    expect(
      (await GET(new Request(url(), { headers: { 'sec-fetch-site': 'cross-site' } }), ctx()))
        .status,
    ).toBe(403)
    expect((await GET(new Request(url('?org=outra')), ctx())).status).toBe(409)
    expect((await GET(new Request(url()), ctx('venda'))).status).toBe(404)
    expect(spies.download).not.toHaveBeenCalled()
  })
  it('sem som próprio: 404 (quem chama toca o som do produto); Storage fora: 502', async () => {
    spies.read.mockResolvedValue({ data: { notice_sound_path: null }, error: null })
    expect((await GET(new Request(url()), ctx())).status).toBe(404)
    spies.read.mockResolvedValue({ data: { notice_sound_path: OLD }, error: null })
    spies.download.mockResolvedValue({ ok: false, error: 'storage_unavailable' })
    expect((await GET(new Request(url()), ctx())).status).toBe(502)
    spies.download.mockResolvedValue({ ok: false, error: 'file_missing' })
    expect((await GET(new Request(url()), ctx())).status).toBe(404)
  })
  it('caminho gravado que não é da clínica da sessão nunca vai ao Storage', async () => {
    spies.read.mockResolvedValue({
      data: { notice_sound_path: 'b6510000-0000-4000-8000-00000000000b/x.mp3' },
      error: null,
    })
    expect((await GET(new Request(url()), ctx())).status).toBe(404)
    expect(spies.download).not.toHaveBeenCalled()
  })
})

describe('POST: trocar o som', () => {
  it('grava o arquivo no caminho montado no servidor, registra e apaga o antigo', async () => {
    const res = await post({ name: '../../b/evil.mp3', bytes: MP3 })
    expect(res.status).toBe(201)
    const [bucket, path, bytes, mime] = spies.upload.mock.calls[0]!
    expect(bucket).toBe('org-sounds')
    expect(path).toMatch(new RegExp(`^${ORG}/[0-9a-f-]{36}\\.mp3$`))
    expect(path).not.toContain('evil')
    expect(mime).toBe('audio/mpeg')
    expect(bytes).toEqual(MP3)
    expect(spies.rpc).toHaveBeenCalledWith('set_notice_sound', { p_org: ORG, p_path: path })
    expect(spies.remove).toHaveBeenCalledWith('org-sounds', OLD)
  })
  it('o tipo vem dos bytes: .mp3 que é PDF é recusado sem tocar no Storage', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 ' + 'x'.repeat(50))
    const res = await post({ name: 'som.mp3', bytes: pdf })
    expect(res.status).toBe(415)
    expect(spies.upload).not.toHaveBeenCalled()
    expect(spies.rpc).not.toHaveBeenCalled()
  })
  it('acima de 1 MB: 413, sem ler além do teto; vazio ou sem arquivo: 400/422', async () => {
    expect((await post({ name: 'g.mp3', bytes: new Uint8Array(1024 * 1024 + 1) })).status).toBe(413)
    expect((await post(null)).status).toBe(400)
    expect((await post({ name: 'v.mp3', bytes: new Uint8Array(0) })).status).toBe(422)
    expect(spies.upload).not.toHaveBeenCalled()
  })
  it('sem a permissão: 403 antes de ler o corpo; outra origem 403; clínica trocada 409', async () => {
    spies.perm.mockResolvedValue({ allowed: false, scope: null })
    expect((await post({ name: 's.mp3', bytes: MP3 })).status).toBe(403)
    spies.perm.mockResolvedValue({ allowed: true, scope: 'team' })
    expect(
      (await post({ name: 's.mp3', bytes: MP3 }, { headers: { 'sec-fetch-site': 'cross-site' } }))
        .status,
    ).toBe(403)
    spies.write.mockResolvedValue({ org: null, refusal: 'clinicChanged' })
    expect((await post({ name: 's.mp3', bytes: MP3 })).status).toBe(409)
    expect(spies.upload).not.toHaveBeenCalled()
    expect(spies.rpc).not.toHaveBeenCalled()
  })
  it('Storage fora: 503 e nada é registrado; banco recusa: o arquivo novo é apagado (sem órfão)', async () => {
    spies.upload.mockResolvedValue(false)
    expect((await post({ name: 's.mp3', bytes: MP3 })).status).toBe(503)
    expect(spies.rpc).not.toHaveBeenCalled()
    spies.upload.mockResolvedValue(true)
    spies.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'forbidden' } })
    expect((await post({ name: 's.mp3', bytes: MP3 })).status).toBe(403)
    expect(spies.remove).toHaveBeenCalledWith('org-sounds', spies.upload.mock.calls.at(-1)![1])
  })
})

describe('DELETE: voltar ao som do produto', () => {
  it('registra o caminho nulo e apaga o arquivo que valia', async () => {
    const res = await del()
    expect(res.status).toBe(200)
    expect(spies.rpc).toHaveBeenCalledWith('set_notice_sound', { p_org: ORG, p_path: undefined })
    expect(spies.remove).toHaveBeenCalledWith('org-sounds', OLD)
  })
  it('sem permissão 403, outra origem 403, e nada é apagado', async () => {
    spies.perm.mockResolvedValue({ allowed: false, scope: null })
    expect((await del()).status).toBe(403)
    spies.perm.mockResolvedValue({ allowed: true, scope: 'team' })
    expect((await del({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(spies.rpc).not.toHaveBeenCalled()
    expect(spies.remove).not.toHaveBeenCalled()
  })
  it('sem som próprio não há o que apagar no Storage', async () => {
    spies.rpc.mockResolvedValue({ data: null, error: null })
    expect((await del()).status).toBe(200)
    expect(spies.remove).not.toHaveBeenCalled()
  })
})
