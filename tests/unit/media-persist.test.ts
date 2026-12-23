import { describe, expect, it, vi } from 'vitest'
import { persistMedia, type MediaPersistDeps } from '@/lib/messaging/media/persist'
import { caminhoDoArquivo, fetchWahaMedia } from '@/lib/messaging/media/waha-source'

const ORG = 'a0000000-0000-4000-8000-00000000000a'
const OUTRA = 'b0000000-0000-4000-8000-00000000000b'
const CONV = 'c0000000-0000-4000-8000-00000000000c'
const MSG = 'd0000000-0000-4000-8000-00000000000d'
const URL_OK = 'http://localhost:3000/api/files/sessao-a/arquivo.jpg'
const server = {
  organizationId: ORG,
  baseUrl: 'http://waha:3000',
  apiKey: 'k',
  session: 'sessao-a',
}
const job = {
  organizationId: ORG,
  messageId: MSG,
  url: URL_OK,
  mime: 'image/jpeg',
  filename: 'foto.jpg',
}

function deps(over: Partial<MediaPersistDeps> = {}): MediaPersistDeps {
  return {
    loadMessage: vi.fn(async () => ({
      conversationId: CONV,
      channelId: 'ch',
      storedPath: null,
      expired: false,
    })),
    loadServer: vi.fn(async () => server),
    fetchMedia: vi.fn(async () => ({ buffer: Buffer.from('bytes'), mime: 'image/jpeg' })),
    upload: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    markStored: vi.fn(async () => true),
    ...over,
  }
}

describe('persistMedia', () => {
  it('baixa do servidor do canal, guarda em <clínica>/<conversa>/<mensagem>.<ext> e grava o caminho', async () => {
    const d = deps()
    expect(await persistMedia(d, job)).toEqual({ ok: true })
    const path = `${ORG}/${CONV}/${MSG}.jpg`
    expect(d.fetchMedia).toHaveBeenCalledWith(server, URL_OK, 'image/jpeg')
    expect(d.upload).toHaveBeenCalledWith(path, expect.any(Buffer), 'image/jpeg')
    expect(d.markStored).toHaveBeenCalledWith(ORG, MSG, path, 'image/jpeg', 5, 'foto.jpg')
  })

  it('mensagem que não é da clínica do job não baixa nada', async () => {
    const d = deps({ loadMessage: vi.fn(async () => null) })
    expect(await persistMedia(d, job)).toEqual({ ok: true })
    expect(d.fetchMedia).not.toHaveBeenCalled()
  })

  it('já guardada ou expirada pela retenção: não baixa de novo', async () => {
    for (const state of [
      { storedPath: 'x/y/z.jpg', expired: false },
      { storedPath: null, expired: true },
    ]) {
      const d = deps({
        loadMessage: vi.fn(async () => ({ conversationId: CONV, channelId: 'ch', ...state })),
      })
      expect(await persistMedia(d, job)).toEqual({ ok: true })
      expect(d.fetchMedia).not.toHaveBeenCalled()
    }
  })

  it('servidor de outra clínica (canal trocado) não é usado', async () => {
    const d = deps({ loadServer: vi.fn(async () => ({ ...server, organizationId: OUTRA })) })
    const r = await persistMedia(d, job)
    expect(r).toMatchObject({ ok: false, terminal: true })
    expect(d.fetchMedia).not.toHaveBeenCalled()
  })

  it('canal sem servidor WAHA: tenta de novo mais tarde', async () => {
    const d = deps({ loadServer: vi.fn(async () => null) })
    expect(await persistMedia(d, job)).toMatchObject({ ok: false, error: 'waha_not_configured' })
  })

  it('falha do WAHA ou do Storage volta para a fila, sem gravar caminho', async () => {
    const a = deps({
      fetchMedia: vi.fn(async () => {
        throw new Error('waha_media_500')
      }),
    })
    expect(await persistMedia(a, job)).toMatchObject({ ok: false, error: 'waha_media_500' })
    const b = deps({ upload: vi.fn(async () => false) })
    expect(await persistMedia(b, job)).toMatchObject({ ok: false, error: 'storage_unavailable' })
    expect(b.markStored).not.toHaveBeenCalled()
  })

  it('endereço de fora do servidor do canal é recusado de vez (sem nova tentativa)', async () => {
    const d = deps({
      fetchMedia: vi.fn(async () => {
        throw new Error('waha_media_untrusted_host')
      }),
    })
    expect(await persistMedia(d, job)).toMatchObject({ ok: false, terminal: true })
  })

  it('arquivo grande demais ou vazio: não tenta de novo', async () => {
    const big = deps({
      fetchMedia: vi.fn(async () => {
        throw Object.assign(new Error('x'), { name: 'MediaTooLargeError' })
      }),
    })
    expect(await persistMedia(big, job)).toMatchObject({ ok: false, terminal: true })
    const empty = deps({
      fetchMedia: vi.fn(async () => ({ buffer: Buffer.alloc(0), mime: 'image/jpeg' })),
    })
    expect(await persistMedia(empty, job)).toMatchObject({ ok: false, terminal: true })
    expect(empty.upload).not.toHaveBeenCalled()
  })

  it('o tipo vem do que o WAHA devolveu, na forma canônica; desconhecido vira .bin', async () => {
    const d = deps({
      fetchMedia: vi.fn(async () => ({
        buffer: Buffer.from('x'),
        mime: 'AUDIO/OGG; codecs=opus; foo=1',
      })),
    })
    await persistMedia(d, job)
    expect(d.upload).toHaveBeenCalledWith(
      `${ORG}/${CONV}/${MSG}.ogg`,
      expect.any(Buffer),
      'audio/ogg; codecs=opus',
    )
    const e = deps({ fetchMedia: vi.fn(async () => ({ buffer: Buffer.from('x'), mime: 'lixo' })) })
    await persistMedia(e, job)
    expect(e.upload).toHaveBeenCalledWith(
      `${ORG}/${CONV}/${MSG}.bin`,
      expect.any(Buffer),
      'application/octet-stream',
    )
  })

  it('banco recusou porque outra tentativa gravou OUTRO caminho: apaga a sobra', async () => {
    const loads = [
      { conversationId: CONV, channelId: 'ch', storedPath: null, expired: false },
      {
        conversationId: CONV,
        channelId: 'ch',
        storedPath: `${ORG}/${CONV}/${MSG}.png`,
        expired: false,
      },
    ]
    const d = deps({
      markStored: vi.fn(async () => false),
      loadMessage: vi.fn(async () => loads.shift()!),
    })
    expect(await persistMedia(d, job)).toEqual({ ok: true })
    expect(d.remove).toHaveBeenCalledWith(`${ORG}/${CONV}/${MSG}.jpg`)
  })

  it('banco recusou porque o MESMO caminho já estava gravado: não apaga o arquivo bom', async () => {
    const path = `${ORG}/${CONV}/${MSG}.jpg`
    const loads = [
      { conversationId: CONV, channelId: 'ch', storedPath: null, expired: false },
      { conversationId: CONV, channelId: 'ch', storedPath: path, expired: false },
    ]
    const d = deps({
      markStored: vi.fn(async () => false),
      loadMessage: vi.fn(async () => loads.shift()!),
    })
    expect(await persistMedia(d, job)).toEqual({ ok: true })
    expect(d.remove).not.toHaveBeenCalled()
  })
})

describe('waha-source: só o servidor do canal', () => {
  it('aceita só arquivo da sessão do canal', () => {
    expect(caminhoDoArquivo('http://x:3000/api/files/s1/a.jpg', 's1')).toBe('/api/files/s1/a.jpg')
    expect(caminhoDoArquivo('http://x/waha/api/s3/bkt/s1/a.jpg', 's1')).toBe('/api/s3/bkt/s1/a.jpg')
    expect(caminhoDoArquivo('http://x:3000/api/files/s2/a.jpg', 's1')).toBeNull()
    expect(caminhoDoArquivo('http://x:3000/api/files/s1/..%2Fx.jpg', 's1')).toBeNull()
    expect(caminhoDoArquivo('http://x:3000/etc/passwd', 's1')).toBeNull()
    expect(caminhoDoArquivo('nao-e-url', 's1')).toBeNull()
  })

  it('o host anunciado nunca é chamado: a base é a do servidor cadastrado, sem seguir redirecionamento', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('abc', { headers: { 'content-type': 'image/png' } }),
    )
    const r = await fetchWahaMedia(
      { baseUrl: 'http://waha:3000/', apiKey: 'k', session: 's1' },
      'http://169.254.169.254/api/files/s1/a.png',
      null,
      fetchImpl as unknown as typeof fetch,
    )
    expect(r.mime).toBe('image/png')
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://waha:3000/api/files/s1/a.png')
    expect(init.redirect).toBe('manual')
    expect((init.headers as Record<string, string>)['X-Api-Key']).toBe('k')
  })

  it('URL de outra sessão ou de fora do padrão nem chega a chamar o servidor', async () => {
    const fetchImpl = vi.fn()
    await expect(
      fetchWahaMedia(
        { baseUrl: 'http://waha:3000', apiKey: 'k', session: 's1' },
        'http://waha:3000/api/files/s2/a.png',
        null,
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow('waha_media_untrusted_host')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('3xx do servidor é falha (não segue)', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'http://evil/' } }),
    )
    await expect(
      fetchWahaMedia(
        { baseUrl: 'http://waha:3000', apiKey: '', session: 's1' },
        'http://x/api/files/s1/a.png',
        null,
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow('waha_media_302')
  })
})
