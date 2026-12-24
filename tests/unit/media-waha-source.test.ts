// Proteção contra endereço de fora (2.1r): só o caminho de um arquivo DA SESSÃO do canal é seguido,
// e sempre sobre o servidor cadastrado.
import { describe, expect, it, vi } from 'vitest'
import { caminhoDoArquivo, fetchWahaMedia } from '@/lib/messaging/media/waha-source'

const server = { baseUrl: 'http://waha.interno:3000/', apiKey: 'k', session: 'sess1' }
const ok = () =>
  new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })

describe('caminhoDoArquivo', () => {
  it('aceita só arquivo da sessão do canal', () => {
    expect(caminhoDoArquivo('http://x/api/files/sess1/a.jpg', 'sess1')).toBe(
      '/api/files/sess1/a.jpg',
    )
    expect(caminhoDoArquivo('http://x/api/s3/bkt/sess1/a.jpg', 'sess1')).toBe(
      '/api/s3/bkt/sess1/a.jpg',
    )
    expect(caminhoDoArquivo('http://x/api/files/outra/a.jpg', 'sess1')).toBeNull()
    expect(caminhoDoArquivo('http://x/api/files/sess1/..%2Fa', 'sess1')).toBeNull()
    expect(caminhoDoArquivo('http://x/api/files/sess1/%252e', 'sess1')).toBeNull()
    expect(caminhoDoArquivo('http://x/qualquer/coisa', 'sess1')).toBeNull()
    expect(caminhoDoArquivo('lixo', 'sess1')).toBeNull()
  })
})

describe('fetchWahaMedia', () => {
  it('baixa do servidor cadastrado, nunca do host anunciado', async () => {
    const f = vi.fn(async () => ok())
    await fetchWahaMedia(server, 'http://169.254.169.254/api/files/sess1/a.png', null, f as never)
    expect(f.mock.calls[0]![0]).toBe('http://waha.interno:3000/api/files/sess1/a.png')
    expect((f.mock.calls[0]![1] as RequestInit).redirect).toBe('manual')
  })
  it('recusa sem chamar a rede quando o caminho não é da sessão', async () => {
    const f = vi.fn(async () => ok())
    await expect(
      fetchWahaMedia(server, 'http://x/api/files/outra/a.png', null, f as never),
    ).rejects.toThrow('waha_media_untrusted_host')
    expect(f).not.toHaveBeenCalled()
  })
  it('redirecionamento não é seguido', async () => {
    const f = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'http://x' } }),
    )
    await expect(
      fetchWahaMedia(server, 'http://x/api/files/sess1/a.png', null, f as never),
    ).rejects.toThrow('waha_media_302')
  })
})
