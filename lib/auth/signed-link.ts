// Link de troca de senha com prazo de 1 hora (1.32-F). O servidor de login usa um prazo só para
// convite e recuperação (24 h, o máximo dele); o convite continua com 24 h (existe "Reenviar
// convite"), e o prazo menor da troca de senha é cobrado pelo app: o link leva `exp` e `sig`,
// HMAC-SHA256 de token_hash|type|exp com AUTH_LINK_SECRET (só no servidor).
// No servidor de login, `recovery` e `magiclink` usam o MESMO token: trocar o tipo no link
// pularia o prazo. Por isso o link de entrada (magiclink, convite de quem já tem conta) também é
// assinado, com 24 h, e conferido. O convite de conta nova (`invite`) usa outro token e fica livre.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { acceptPath, type AcceptType } from '@/lib/auth/accept-params'

export const RECOVERY_LINK_TTL_SECONDS = 3600
export const MAGICLINK_TTL_SECONDS = 86_400
const SIGNED_TYPES: Record<string, number> = {
  recovery: RECOVERY_LINK_TTL_SECONDS,
  magiclink: MAGICLINK_TTL_SECONDS,
}
const MIN_SECRET_LENGTH = 32

export type SignedLinkCheck = 'valid' | 'expired' | 'invalid'

/** Segredo das assinaturas. Sem ele (ou curto demais), erro claro. */
export function authLinkSecret(): string {
  const secret = process.env.AUTH_LINK_SECRET ?? ''
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `AUTH_LINK_SECRET não configurado (precisa de pelo menos ${MIN_SECRET_LENGTH} caracteres)`,
    )
  }
  return secret
}

function sign(tokenHash: string, type: string, exp: string, secret: string): string {
  return createHmac('sha256', secret).update(`${tokenHash}|${type}|${exp}`).digest('hex')
}

/** `exp` (agora + prazo do tipo: 1 h na troca de senha, 24 h na entrada) e `sig` para o link. */
export function signedLinkParams(
  tokenHash: string,
  type: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): { exp: string; sig: string } {
  const exp = String(nowSeconds + (SIGNED_TYPES[type] ?? RECOVERY_LINK_TTL_SECONDS))
  return { exp, sig: sign(tokenHash, type, exp, secret) }
}

/** Confere assinatura e prazo. Assinatura errada ou ausente: 'invalid'; prazo passado: 'expired'. */
export function checkSignedLink(
  tokenHash: string,
  type: string,
  exp: unknown,
  sig: unknown,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): SignedLinkCheck {
  if (typeof exp !== 'string' || !/^[0-9]{1,12}$/.test(exp)) return 'invalid'
  if (typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return 'invalid'
  const expected = Buffer.from(sign(tokenHash, type, exp, secret), 'hex')
  if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return 'invalid'
  return Number(exp) < nowSeconds ? 'expired' : 'valid'
}

/**
 * O link de e-mail pode seguir? Troca de senha e entrada (`recovery`, `magiclink`) só com
 * assinatura válida e no prazo; o convite de conta nova (`invite`) fica com o servidor de login.
 */
export function emailLinkUsable(
  tokenHash: string,
  type: string,
  exp: unknown,
  sig: unknown,
): boolean {
  if (!(type in SIGNED_TYPES)) return true
  return checkSignedLink(tokenHash, type, exp, sig, authLinkSecret()) === 'valid'
}

/** Endereço completo do link de e-mail, já assinado quando o tipo pede. */
export function signedAcceptUrl(
  origin: string,
  tokenHash: string,
  type: AcceptType,
  org?: string,
): string {
  const url = new URL(acceptPath(tokenHash, type, org), origin)
  if (type in SIGNED_TYPES) {
    const signed = signedLinkParams(tokenHash, type, authLinkSecret())
    url.searchParams.set('exp', signed.exp)
    url.searchParams.set('sig', signed.sig)
  }
  return url.toString()
}

/** Para onde vai o link recusado: troca de senha "expirou, peça outro"; entrada, pedir à clínica. */
export function refusedLinkPath(type: string): string {
  return type === 'recovery' ? '/login?error=expired' : '/login?error=invite'
}
