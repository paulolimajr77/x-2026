import { describe, expect, it } from 'vitest'
import { readLimitedBody } from '@/lib/channels/body'

const MAX = 1_048_576

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(ch)
      c.close()
    },
  })
}

// Request sem content-length: o corpo vem em fluxo (duplex).
function req(body: ReadableStream<Uint8Array> | null, headers: Record<string, string> = {}) {
  return new Request('http://x/api', {
    method: 'POST',
    body,
    headers,
    // @ts-expect-error duplex é exigido pelo Node para corpo em fluxo
    duplex: 'half',
  })
}

describe('readLimitedBody', () => {
  it('exatamente 1 MiB sem content-length passa', async () => {
    const out = await readLimitedBody(req(streamOf([new Uint8Array(MAX).fill(97)])), MAX)
    expect(out).not.toBeNull()
    expect(out!.length).toBe(MAX)
  })

  it('1 MiB + 1 byte sem content-length dá null (413)', async () => {
    const out = await readLimitedBody(req(streamOf([new Uint8Array(MAX + 1).fill(97)])), MAX)
    expect(out).toBeNull()
  })

  it('para de ler assim que passa do limite (não lê o resto)', async () => {
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += 1
        c.enqueue(new Uint8Array(MAX / 4).fill(97))
        if (pulled > 50) c.close()
      },
    })
    expect(await readLimitedBody(req(body), MAX)).toBeNull()
    expect(pulled).toBeLessThan(10)
  })

  it('content-length declarado acima do limite dá null sem ler', async () => {
    const r = new Request('http://x/api', {
      method: 'POST',
      body: 'oi',
      headers: { 'content-length': String(MAX + 1) },
    })
    expect(await readLimitedBody(r, MAX)).toBeNull()
  })

  it('corpo vazio e texto comum voltam como texto', async () => {
    expect(await readLimitedBody(req(null), MAX)).toBe('')
    expect(
      await readLimitedBody(new Request('http://x', { method: 'POST', body: 'olá' }), MAX),
    ).toBe('olá')
  })
})

// A assinatura do webhook é calculada sobre o texto lido: ele não pode mudar nem um byte.
describe('readLimitedBody: bytes intactos', () => {
  it('caractere multibyte dividido entre pedaços e BOM preservados', async () => {
    const bytes = Buffer.from('\uFEFFação 😀', 'utf8')
    const chunks = [...bytes].map((b) => new Uint8Array([b]))
    const out = await readLimitedBody(req(streamOf(chunks)), MAX)
    expect(out).toBe('\uFEFFação 😀')
    expect(Buffer.from(out!, 'utf8').equals(bytes)).toBe(true)
  })
})
