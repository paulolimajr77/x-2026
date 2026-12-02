// Registro de erros da aplicação: uma linha JSON por erro, sem dado pessoal.
// Nunca grava corpo do pedido, cabeçalhos, e-mail ou nome.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const JWT = /eyJ[\w-]*\.[\w-]*\.[\w-]*/g
const EMAIL = /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[^\s@<>()"',;]+/g
const QUERY = /\?\S+/g
const LONG_TOKEN = /[A-Za-z0-9+/_=-]{32,}/g
const NUMBER = /\+?\(?\d[\d\s.\-()]*\d/g

function maskNumbers(text: string): string {
  return text.replace(NUMBER, (m) => (m.replace(/\D/g, '').length >= 8 ? '[num]' : m))
}

function sanitizePart(text: string): string {
  let out = text.replace(JWT, '[token]')
  out = out.replace(EMAIL, '[email]')
  out = out.replace(QUERY, '?[…]')
  out = out.replace(LONG_TOKEN, '[token]')
  return maskNumbers(out)
}

/** Remove dado pessoal e segredo de um texto. UUID fica (serve para achar a clínica). */
export function sanitizeForLog(text: string): string {
  const uuids = text.match(UUID) ?? []
  const parts = text.split(UUID).map(sanitizePart)
  return parts.reduce((acc, part, i) => acc + (i > 0 ? uuids[i - 1] : '') + part, '')
}

export type LogErrorContext = {
  route?: string
  method?: string
  digest?: string
  orgId?: string
}

const MAX_STACK_LINES = 10

export function logError(error: unknown, ctx: LogErrorContext): void {
  const err = error instanceof Error ? error : undefined
  const message = err ? err.message : typeof error === 'string' ? error : 'erro desconhecido'
  const stack = err?.stack ? err.stack.split('\n').slice(0, MAX_STACK_LINES).join('\n') : undefined
  const route = ctx.route ? ctx.route.split('?')[0] : undefined
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'error',
      name: err?.name ?? 'Error',
      message: sanitizeForLog(message),
      stack: stack ? sanitizeForLog(stack) : undefined,
      route,
      method: ctx.method,
      digest: ctx.digest,
      orgId: ctx.orgId,
    }),
  )
}
