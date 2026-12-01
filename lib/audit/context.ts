// SÓ SERVIDOR. Usa o segredo AUDIT_CONTEXT_SECRET; nunca importe em componente de cliente.
//
// Contexto de auditoria enviado pelo servidor do app ao banco (PostgREST) em cabeçalhos:
//   x-audit-context   = base64url(JSON {origin, sub?, ip?, userAgent?, requestedBy?, confirmedBy?, exp})
//   x-audit-signature = hex(HMAC-SHA256(x-audit-context, segredo))
// O banco (app.current_audit_context) só confia no contexto se a assinatura conferir com o
// mesmo segredo gravado em app.audit_secret e se `exp` não tiver passado. Sem isso, a
// escrita de um usuário comum é registrada com origem 'ui'.
// `sub` = usuário atendido (userId). Para usuário logado o banco exige sub = auth.uid()
// (senão recusa com wrong_user): uma assinatura emitida para X não serve para Y.
import 'server-only'
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'

export const AUDIT_ORIGINS = [
  'ui',
  'ai_agent',
  'assistant',
  'api',
  'automation',
  'system',
  'support',
] as const

export type AuditOrigin = (typeof AUDIT_ORIGINS)[number]

export type AuditContext = {
  origin: AuditOrigin
  /** Usuário atendido (vai como `sub`). Obrigatório quando a requisição usa a sessão de um usuário. */
  userId?: string
  ip?: string
  userAgent?: string
  requestedBy?: string
  confirmedBy?: string
}

export const AUDIT_CONTEXT_HEADER = 'x-audit-context'
export const AUDIT_SIGNATURE_HEADER = 'x-audit-signature'
export const AUDIT_CONTEXT_TTL_SECONDS = 60

export type AuditHeaders = {
  [AUDIT_CONTEXT_HEADER]: string
  [AUDIT_SIGNATURE_HEADER]: string
}

const MIN_SECRET_LENGTH = 32
const MAX_USER_AGENT_LENGTH = 512
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isAuditOrigin(value: unknown): value is AuditOrigin {
  return typeof value === 'string' && (AUDIT_ORIGINS as readonly string[]).includes(value)
}

function assertValidContext(ctx: AuditContext): void {
  if (!isAuditOrigin(ctx?.origin)) {
    throw new Error(`Origem de auditoria inválida: ${String(ctx?.origin)}`)
  }
  if (ctx.ip !== undefined && isIP(ctx.ip) === 0) {
    throw new Error('IP de auditoria inválido')
  }
  if (ctx.userId !== undefined && !UUID_RE.test(ctx.userId)) {
    throw new Error('userId precisa ser um UUID')
  }
  if (ctx.requestedBy !== undefined && !UUID_RE.test(ctx.requestedBy)) {
    throw new Error('requestedBy precisa ser um UUID')
  }
  if (ctx.confirmedBy !== undefined && !UUID_RE.test(ctx.confirmedBy)) {
    throw new Error('confirmedBy precisa ser um UUID')
  }
  // Lei 6: ação do assistente interno só depois de "Confirmar", com quem pediu e quem confirmou.
  if (ctx.origin === 'assistant') {
    if (ctx.requestedBy === undefined) {
      throw new Error('Ação do assistente exige requestedBy')
    }
    if (ctx.confirmedBy === undefined) {
      throw new Error('Ação do assistente exige quem confirmou (confirmedBy)')
    }
  }
}

function assertValidSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`Segredo de auditoria ausente ou com menos de ${MIN_SECRET_LENGTH} caracteres`)
  }
}

/**
 * Monta os dois cabeçalhos assinados do contexto de auditoria, válidos por 60 s.
 * Lança erro (sem montar nada) se a origem, o IP, os UUIDs ou o segredo forem inválidos.
 */
export function signAuditContext(
  ctx: AuditContext,
  secret: string,
  nowMs: number = Date.now(),
): AuditHeaders {
  assertValidContext(ctx)
  assertValidSecret(secret)

  const payload: Record<string, string | number> = { origin: ctx.origin }
  if (ctx.userId !== undefined) payload.sub = ctx.userId
  if (ctx.ip !== undefined) payload.ip = ctx.ip
  if (ctx.userAgent !== undefined) payload.userAgent = ctx.userAgent.slice(0, MAX_USER_AGENT_LENGTH)
  if (ctx.requestedBy !== undefined) payload.requestedBy = ctx.requestedBy
  if (ctx.confirmedBy !== undefined) payload.confirmedBy = ctx.confirmedBy
  payload.exp = Math.floor(nowMs / 1000) + AUDIT_CONTEXT_TTL_SECONDS

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = createHmac('sha256', secret).update(encoded, 'utf8').digest('hex')

  return { [AUDIT_CONTEXT_HEADER]: encoded, [AUDIT_SIGNATURE_HEADER]: signature }
}

export type AuditFetchOptions = {
  /** Relógio (ms). Padrão: Date.now. */
  now?: () => number
  /** fetch de base. Padrão: o fetch global. */
  fetch?: typeof fetch
}

/**
 * Devolve um `fetch` que assina o contexto NO MOMENTO de cada pedido (validade de 60 s
 * contada a partir do envio). Assim um pedido feito muito depois do início continua
 * com contexto válido. Sobrescreve qualquer x-audit-* que já esteja no pedido.
 *
 * Valida origem, IP, UUIDs e segredo na criação, antes de qualquer pedido.
 */
export function createAuditFetch(
  ctx: AuditContext,
  secret: string,
  options: AuditFetchOptions = {},
): typeof fetch {
  assertValidContext(ctx)
  assertValidSecret(secret)
  const now = options.now ?? Date.now
  const baseFetch = options.fetch ?? globalThis.fetch

  return (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    for (const [name, value] of Object.entries(signAuditContext(ctx, secret, now()))) {
      headers.set(name, value)
    }
    return baseFetch(input, { ...init, headers })
  }
}

export type WithAuditContextOptions = AuditFetchOptions & {
  /** Segredo HMAC. Padrão: process.env.AUDIT_CONTEXT_SECRET. */
  secret?: string
}

/**
 * Roda `fn` com um cliente do banco que leva o contexto de auditoria assinado em todas as
 * requisições. Cada chamada do supabase-js é uma requisição (e uma transação) separada, por
 * isso o contexto vai em cabeçalho e não num RPC prévio. A assinatura é feita a cada
 * pedido (ver createAuditFetch), não uma vez só no início.
 *
 * `createClient` recebe o fetch com auditoria e devolve o cliente, por exemplo:
 *   (auditFetch) => createClient(url, key, { global: { fetch: auditFetch }, ...auth })
 * O tipo do cliente é genérico para este módulo não depender do supabase-js.
 *
 * Valida origem, IP, UUIDs e segredo ANTES de criar o cliente ou rodar `fn`.
 */
export async function withAuditContext<C, T>(
  createClient: (auditFetch: typeof fetch) => C,
  ctx: AuditContext,
  fn: (db: C) => Promise<T>,
  options: WithAuditContextOptions = {},
): Promise<T> {
  assertValidContext(ctx)
  const secret = options.secret ?? process.env.AUDIT_CONTEXT_SECRET
  if (!secret) {
    throw new Error('AUDIT_CONTEXT_SECRET não configurado')
  }
  const auditFetch = createAuditFetch(ctx, secret, { now: options.now, fetch: options.fetch })
  return fn(createClient(auditFetch))
}
