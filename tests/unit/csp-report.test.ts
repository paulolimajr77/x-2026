// 1.32-B: /api/csp-report recebe os relatórios da CSP. Aceita só POST, corpo até 8 KB, grava no
// registro de erros SÓ a diretiva e o domínio bloqueado (nunca a URL inteira nem o corpo, que
// podem ter token ou dado pessoal), no máximo 100 por minuto, e responde 204.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ logged: [] as { message: string; route?: string }[] }))
vi.mock('@/lib/observability/log-error', () => ({
  logError: (err: unknown, ctx: { route?: string }) =>
    h.logged.push({ message: err instanceof Error ? err.message : String(err), route: ctx.route }),
}))

import { GET, POST } from '@/app/api/csp-report/route'
import { resetCspReportLimit } from '@/lib/security/csp-report'

const SECRET_URL = 'https://evil.example.com/x.js?token=SEGREDO123&email=maria@clinica.pt'

function legacy(body: unknown): Request {
  return new Request('http://localhost/api/csp-report', {
    method: 'POST',
    headers: { 'content-type': 'application/csp-report' },
    body: JSON.stringify(body),
  })
}

describe('rota do relatório da CSP', () => {
  beforeEach(() => {
    h.logged.length = 0
    resetCspReportLimit()
  })

  it('grava só a diretiva e o domínio (formato antigo)', async () => {
    const res = await POST(
      legacy({
        'csp-report': {
          'document-uri': 'https://clinica.exemplo/pacientes/123?token=ABC',
          'violated-directive': 'script-src-elem',
          'effective-directive': 'script-src-elem',
          'blocked-uri': SECRET_URL,
        },
      }),
    )
    expect(res.status).toBe(204)
    expect(h.logged).toHaveLength(1)
    expect(h.logged[0].message).toContain('script-src-elem')
    expect(h.logged[0].message).toContain('evil.example.com')
    expect(h.logged[0].message).not.toContain('SEGREDO123')
    expect(h.logged[0].message).not.toContain('maria')
    expect(h.logged[0].message).not.toContain('/x.js')
    expect(h.logged[0].message).not.toContain('pacientes')
  })

  it('formato novo (Reporting API)', async () => {
    const res = await POST(
      new Request('http://localhost/api/csp-report', {
        method: 'POST',
        headers: { 'content-type': 'application/reports+json' },
        body: JSON.stringify([
          {
            type: 'csp-violation',
            body: { effectiveDirective: 'img-src', blockedURL: SECRET_URL },
          },
        ]),
      }),
    )
    expect(res.status).toBe(204)
    expect(h.logged[0].message).toContain('img-src')
    expect(h.logged[0].message).toContain('evil.example.com')
    expect(h.logged[0].message).not.toContain('SEGREDO123')
  })

  it('bloqueio sem URL (inline, eval) grava a palavra, não o trecho', async () => {
    await POST(
      legacy({
        'csp-report': {
          'effective-directive': 'script-src',
          'blocked-uri': 'inline',
          'script-sample': 'alert("maria@clinica.pt")',
        },
      }),
    )
    expect(h.logged[0].message).toContain('inline')
    expect(h.logged[0].message).not.toContain('maria')
  })

  it('corpo acima de 8 KB é recusado sem gravar', async () => {
    const big = 'a'.repeat(9 * 1024)
    const res = await POST(
      legacy({ 'csp-report': { 'effective-directive': 'script-src', 'blocked-uri': big } }),
    )
    expect(res.status).toBe(413)
    expect(h.logged).toHaveLength(0)
  })

  it('corpo em partes (sem content-length) acima de 8 KB é recusado sem ler tudo', async () => {
    const chunk = new TextEncoder().encode('a'.repeat(4096))
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 1000) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const res = await POST(
      new Request('http://localhost/api/csp-report', {
        method: 'POST',
        body: stream,
        // @ts-expect-error -- exigido pelo Node para corpo em stream
        duplex: 'half',
      }),
    )
    expect(res.status).toBe(413)
    expect(pulled).toBeLessThan(10)
    expect(h.logged).toHaveLength(0)
  })

  it('corpo que não é JSON: 204 e nada gravado', async () => {
    const res = await POST(
      new Request('http://localhost/api/csp-report', { method: 'POST', body: 'lixo{' }),
    )
    expect(res.status).toBe(204)
    expect(h.logged).toHaveLength(0)
  })

  it('no máximo 100 por minuto', async () => {
    for (let i = 0; i < 120; i++) {
      await POST(
        legacy({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'data' } }),
      )
    }
    expect(h.logged).toHaveLength(100)
  })

  it('GET não é aceito', async () => {
    const res = GET()
    expect(res.status).toBe(405)
  })
})
