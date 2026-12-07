// Relatórios da CSP (1.32-B; a política vai só como relatório). Usado por app/api/csp-report,
// rota pública no proxy (proxy.ts):
// o navegador manda sem sessão. Grava no registro de erros (1.0) SÓ a diretiva e o DOMÍNIO
// bloqueado: nunca a URL inteira (pode ter token), a página de origem nem o trecho do script
// (podem ter dado pessoal). Corpo até 8 KB e no máximo 100 por minuto por instância.
import { logError } from '@/lib/observability/log-error'

const MAX_BODY = 8 * 1024
const MAX_PER_MINUTE = 100
let windowStart = 0
let count = 0

/** Só para os testes: zera o limite por minuto. */
export function resetCspReportLimit(): void {
  windowStart = 0
  count = 0
}

function allow(now: number): boolean {
  if (now - windowStart >= 60_000) {
    windowStart = now
    count = 0
  }
  count += 1
  return count <= MAX_PER_MINUTE
}

const KEYWORDS = new Set([
  'inline',
  'eval',
  'data',
  'blob',
  'self',
  'wasm-eval',
  'trusted-types-sink',
])

/** Domínio do que foi bloqueado, ou a palavra-chave do navegador (inline, eval, data...). */
function blockedWhere(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return 'desconhecido'
  const word = raw.toLowerCase().replace(/:$/, '')
  if (KEYWORDS.has(word)) return word
  try {
    const url = new URL(raw)
    if (
      url.protocol === 'http:' ||
      url.protocol === 'https:' ||
      url.protocol === 'wss:' ||
      url.protocol === 'ws:'
    )
      return url.hostname.slice(0, 253)
    return url.protocol.replace(/:$/, '').slice(0, 20)
  } catch {
    return 'desconhecido'
  }
}

function directive(raw: unknown): string {
  return typeof raw === 'string' && /^[a-z-]{1,40}$/.test(raw) ? raw : 'desconhecida'
}

type Violation = { directive: string; where: string }

function violations(body: unknown): Violation[] {
  // Formato antigo (report-uri): { "csp-report": { ... } }
  if (body && typeof body === 'object' && !Array.isArray(body) && 'csp-report' in body) {
    const r = (body as Record<string, unknown>)['csp-report'] as Record<string, unknown> | null
    if (!r || typeof r !== 'object') return []
    return [
      {
        directive: directive(r['effective-directive'] ?? r['violated-directive']),
        where: blockedWhere(r['blocked-uri']),
      },
    ]
  }
  // Formato novo (Reporting API): [{ type: 'csp-violation', body: { ... } }]
  if (Array.isArray(body)) {
    return body
      .filter((r) => r && typeof r === 'object' && r.type === 'csp-violation' && r.body)
      .slice(0, 10)
      .map((r) => ({
        directive: directive(r.body.effectiveDirective),
        where: blockedWhere(r.body.blockedURL),
      }))
  }
  return []
}

/** Lê o corpo até 8 KB e para cedo (corpo em partes não traz content-length). */
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.byteLength
  }
  return new TextDecoder().decode(all)
}

export async function handleCspReport(request: Request): Promise<Response> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_BODY) return new Response(null, { status: 413 })
  const text = await readCapped(request)
  if (text === null) return new Response(null, { status: 413 })

  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return new Response(null, { status: 204 })
  }

  for (const v of violations(body)) {
    if (!allow(Date.now())) break
    logError(new Error(`csp: ${v.directive} bloqueou ${v.where}`), {
      route: '/api/csp-report',
      method: 'POST',
    })
  }
  return new Response(null, { status: 204 })
}

export function cspReportMethodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } })
}
