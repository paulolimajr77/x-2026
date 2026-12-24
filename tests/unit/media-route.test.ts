import { describe, expect, it, vi } from 'vitest'
import { serveMedia, type ServeInput } from '@/lib/messaging/media/serve'

const ORG = 'a0000000-0000-4000-8000-00000000000a'
const OUTRA = 'b0000000-0000-4000-8000-00000000000b'
const MSG = 'd0000000-0000-4000-8000-00000000000d'
const PATH = `${ORG}/c0000000-0000-4000-8000-00000000000c/${MSG}.jpg`

function input(row: Record<string, unknown> | null, over: Partial<ServeInput> = {}) {
  const eq = vi.fn()
  const chain = {
    select: vi.fn(() => chain),
    eq: eq.mockImplementation(() => chain),
    maybeSingle: vi.fn(async () => ({ data: row, error: null })),
  }
  const open = vi.fn(async () => ({
    ok: true as const,
    response: new Response('bytes', {
      headers: { 'content-length': '5', 'accept-ranges': 'bytes' },
    }),
  }))
  const i = {
    db: { from: vi.fn(() => chain) },
    organizationId: ORG,
    timezone: 'Europe/Lisbon',
    messageId: MSG,
    range: null,
    download: false,
    open,
    ...over,
  } as unknown as ServeInput
  return { i, open, eq }
}
const row = (over: Record<string, unknown> = {}) => ({
  id: MSG,
  media_storage_path: PATH,
  media_mime: 'image/jpeg',
  media_filename: null,
  media_expired_at: null,
  sent_at: '2026-12-23T10:05:00Z',
  created_at: '2026-12-23T10:05:00Z',
  ...over,
})

describe('serveMedia', () => {
  it('entrega os bytes com o tipo, sem sniff, e filtra pela clínica da sessão', async () => {
    const { i, open, eq } = input(row())
    const r = (await serveMedia(i)) as Response
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/jpeg')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('content-disposition')).toBeNull()
    expect(await r.text()).toBe('bytes')
    expect(open).toHaveBeenCalledWith('conversation-media', PATH, null)
    expect(eq).toHaveBeenCalledWith('organization_id', ORG)
  })

  it('mensagem que a sessão não vê (outra clínica ou sem permissão): 404, sem tocar o Storage', async () => {
    const { i, open } = input(null)
    expect(await serveMedia(i)).toEqual({ status: 404, error: 'not_found' })
    expect(open).not.toHaveBeenCalled()
  })

  it('caminho de outra clínica na linha nunca é aberto', async () => {
    const { i, open } = input(row({ media_storage_path: `${OUTRA}/x/${MSG}.jpg` }))
    expect(await serveMedia(i)).toEqual({ status: 404, error: 'not_found' })
    expect(open).not.toHaveBeenCalled()
  })

  it('apagada pela retenção: 410; ainda sem arquivo: 404 media_pending', async () => {
    expect(await serveMedia(input(row({ media_expired_at: '2026-12-01T00:00:00Z' })).i)).toEqual({
      status: 410,
      error: 'expired',
    })
    expect(await serveMedia(input(row({ media_storage_path: null })).i)).toEqual({
      status: 404,
      error: 'media_pending',
    })
  })

  it('tipo fora da lista que abre na aba sai como anexo (HTML nunca roda na nossa origem)', async () => {
    const r = (await serveMedia(input(row({ media_mime: 'text/html' })).i)) as Response
    expect(r.headers.get('content-disposition')).toBe('attachment')
  })

  it('"Baixar" leva o nome original, ou um nome legível no fuso da clínica', async () => {
    const a = (await serveMedia(
      input(row({ media_filename: 'exame ç.pdf', media_mime: 'application/pdf' }), {
        download: true,
      }).i,
    )) as Response
    expect(a.headers.get('content-disposition')).toContain("filename*=UTF-8''exame%20%C3%A7.pdf")
    const b = (await serveMedia(input(row(), { download: true }).i)) as Response
    expect(b.headers.get('content-disposition')).toContain('foto-2026-12-23-10h05-d00000')
  })

  it('o Range do navegador vai ao Storage e o 206 volta com o cabeçalho de faixa', async () => {
    const { i, open } = input(row(), { range: 'bytes=0-1' })
    open.mockResolvedValueOnce({
      ok: true,
      response: new Response('by', { status: 206, headers: { 'content-range': 'bytes 0-1/5' } }),
    })
    const r = (await serveMedia(i)) as Response
    expect(open).toHaveBeenCalledWith('conversation-media', PATH, 'bytes=0-1')
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 0-1/5')
  })

  it('Storage fora: 502; objeto sumido: 404', async () => {
    const a = input(row())
    a.open.mockResolvedValueOnce({ ok: false, error: 'storage_unavailable' } as never)
    expect(await serveMedia(a.i)).toEqual({ status: 502, error: 'storage_unavailable' })
    const b = input(row())
    b.open.mockResolvedValueOnce({ ok: false, error: 'file_missing' } as never)
    expect(await serveMedia(b.i)).toEqual({ status: 404, error: 'file_missing' })
  })
})
