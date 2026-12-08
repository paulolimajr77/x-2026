// 1.32-B: CSP só como relatório (Content-Security-Policy-Report-Only) com nonce novo a cada
// pedido, e Permissions-Policy em toda resposta.
import { describe, expect, it } from 'vitest'
import nextConfig from '@/next.config'
import { buildCsp, CSP_HEADER, newNonce, PERMISSIONS_POLICY } from '@/lib/security/headers'

function directives(csp: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of csp
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const [name, ...rest] = part.split(/\s+/)
    map.set(name, rest.join(' '))
  }
  return map
}

describe('CSP (só relatório)', () => {
  it('vai no cabeçalho de relatório, não no que bloqueia', () => {
    expect(CSP_HEADER).toBe('Content-Security-Policy-Report-Only')
  })

  it('cada diretiva', () => {
    const d = directives(buildCsp('abc123'))
    expect(d.get('default-src')).toBe("'self'")
    expect(d.get('script-src')).toBe("'self' 'nonce-abc123' 'strict-dynamic'")
    expect(d.get('style-src')).toBe("'self' 'unsafe-inline'")
    expect(d.get('img-src')).toBe("'self' data: blob:")
    expect(d.get('font-src')).toBe("'self'")
    expect(d.get('connect-src')).toBe("'self'")
    expect(d.get('frame-ancestors')).toBe("'none'")
    expect(d.get('base-uri')).toBe("'self'")
    expect(d.get('form-action')).toBe("'self'")
    expect(d.get('object-src')).toBe("'none'")
    expect(d.get('report-uri')).toBe('/api/csp-report')
    expect(d.size).toBe(11)
  })

  it("'unsafe-eval' só em desenvolvimento (o React usa eval só lá)", () => {
    expect(buildCsp('n', { dev: true })).toContain("'unsafe-eval'")
    expect(buildCsp('n', { dev: false })).not.toContain("'unsafe-eval'")
    expect(buildCsp('n')).not.toContain("'unsafe-eval'")
  })

  it('nonce diferente a cada chamada, em base64', () => {
    const seen = new Set(Array.from({ length: 50 }, () => newNonce()))
    expect(seen.size).toBe(50)
    for (const n of seen) expect(n).toMatch(/^[A-Za-z0-9+/]+=*$/)
  })
})

describe('página pública do link (/c)', () => {
  it('sem referrer, fora dos buscadores e sem cache', async () => {
    const rules = await nextConfig.headers!()
    const intake = rules.find((r) => r.source === '/c/:path*')
    expect(intake?.headers).toEqual([
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      { key: 'Cache-Control', value: 'no-store' },
    ])
  })
})

describe('Permissions-Policy', () => {
  it('microfone só para o próprio site; câmera, localização, pagamento e USB fechados', () => {
    expect(PERMISSIONS_POLICY).toBe(
      'camera=(), microphone=(self), geolocation=(), payment=(), usb=()',
    )
  })

  it('vai em toda resposta (next.config)', async () => {
    const rules = await nextConfig.headers!()
    const all = rules.find((r) => r.source === '/:path*')
    expect(all?.headers).toContainEqual({ key: 'Permissions-Policy', value: PERMISSIONS_POLICY })
  })
})
