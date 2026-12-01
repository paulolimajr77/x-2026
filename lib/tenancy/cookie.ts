// SÓ SERVIDOR. Cookie assinado da clínica ativa.
// Formato: <orgId>.<hex(HMAC-SHA256("active_org:v1:<userId>:<orgId>", AUTH_COOKIE_SECRET))>
// A assinatura prende o cookie ao usuário: o cookie de um usuário não vale para outro.
// A assinatura NÃO é a autorização: getActiveOrg confere o vínculo ativo no banco a cada
// leitura. Ela só evita que um id forjado chegue até lá.
import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'

const MIN_SECRET_LENGTH = 32
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX64_RE = /^[0-9a-f]{64}$/

export function assertCookieSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_COOKIE_SECRET ausente ou com menos de ${MIN_SECRET_LENGTH} caracteres`)
  }
}

/** Comparação em tempo constante (não vaza, pelo tempo, quantos caracteres conferem). */
export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ab.length !== bb.length) {
    // Mesmo custo de uma comparação, mas o resultado é sempre falso.
    timingSafeEqual(ab, ab)
    return false
  }
  return timingSafeEqual(ab, bb)
}

function mac(userId: string, orgId: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`active_org:v1:${userId}:${orgId}`, 'utf8')
    .digest('hex')
}

export function signActiveOrgCookie(userId: string, orgId: string, secret: string): string {
  assertCookieSecret(secret)
  return `${orgId}.${mac(userId, orgId, secret)}`
}

/** Devolve o id da clínica se a assinatura conferir para este usuário; senão null. */
export function verifyActiveOrgCookie(
  value: string | undefined | null,
  userId: string,
  secret: string,
): string | null {
  assertCookieSecret(secret)
  if (typeof value !== 'string' || value.length > 200) return null
  const parts = value.split('.')
  if (parts.length !== 2) return null
  const [orgId, signature] = parts
  if (!UUID_RE.test(orgId) || !HEX64_RE.test(signature)) return null
  return constantTimeEqual(signature, mac(userId, orgId, secret)) ? orgId : null
}
