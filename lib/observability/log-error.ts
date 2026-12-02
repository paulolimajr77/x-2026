// Registro de erros da aplicação: uma linha JSON por erro, sem dado pessoal.
// Nunca grava corpo do pedido, cabeçalhos, e-mail ou nome.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const JWT = /eyJ[\w-]*\.[\w-]*\.[\w-]*/g
const EMAIL = /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[^\s@<>()"',;]+/g
const QUERY = /\?(?=\S)[^\r\n]*/g
const PG_KEY = /Key \(([^)]*)\)=\([^)]*\)/g
const DETAILS = /details:[^\r\n]*/gi
const LONG_TOKEN = /[A-Za-z0-9+/_=-]{32,}/g
const NUMBER = /\+?\(?\d[\d\s.\-()]*\d/g

function maskNumbers(text: string): string {
  return text.replace(NUMBER, (m) => (m.replace(/\D/g, '').length >= 8 ? '[num]' : m))
}

// Teto de entrada: as regexes de e-mail e número são quadráticas em texto longo sem espaço.
const MAX_INPUT = 4000

function sanitizePart(text: string): string {
  let out = text.replace(JWT, '[token]')
  out = out.replace(EMAIL, '[email]')
  out = out.replace(LONG_TOKEN, '[token]')
  return maskNumbers(out)
}

/** Remove dado pessoal e segredo de um texto. UUID fica (serve para achar a clínica). */
export function sanitizeForLog(text: string): string {
  // a query some primeiro, no texto inteiro: um UUID dentro dela não pode cortar o contexto
  const clean = text
    .slice(0, MAX_INPUT)
    .replace(QUERY, '?[…]')
    .replace(PG_KEY, 'Key ($1)=([…])')
    .replace(DETAILS, 'details: […]')
  const uuids = clean.match(UUID) ?? []
  const parts = clean.split(UUID).map(sanitizePart)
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
  const raw = err ? err.message : typeof error === 'string' ? error : 'erro desconhecido'
  const message = raw.slice(0, 2000)
  const stack = err?.stack
    ? err.stack.slice(0, 4000).split('\n').slice(0, MAX_STACK_LINES).join('\n')
    : undefined
  const route = ctx.route ? sanitizeForLog(ctx.route.split('?')[0].slice(0, 500)) : undefined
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
