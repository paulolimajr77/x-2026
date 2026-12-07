// Link de troca de senha com prazo de 1 hora (1.32-F). O servidor de login usa um prazo só para
// convite e recuperação (24 h, o máximo dele); o convite continua com 24 h (existe "Reenviar
// convite"), e o prazo menor da troca de senha é cobrado pelo app: o link leva `exp` e `sig`,
// HMAC-SHA256 de token_hash|type|exp com AUTH_LINK_SECRET (só no servidor).
import { createHmac, timingSafeEqual } from 'node:crypto'

export const RECOVERY_LINK_TTL_SECONDS = 3600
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

/** `exp` (agora + 1 h, em segundos) e `sig` para pôr no link. */
export function signedLinkParams(
  tokenHash: string,
  type: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): { exp: string; sig: string } {
  const exp = String(nowSeconds + RECOVERY_LINK_TTL_SECONDS)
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
 * O link de e-mail pode seguir? Só a troca de senha (`recovery`) é conferida aqui; convite e
 * entrada (`invite`, `magiclink`) ficam com o prazo do servidor de login.
 */
export function emailLinkUsable(
  tokenHash: string,
  type: string,
  exp: unknown,
  sig: unknown,
): boolean {
  if (type !== 'recovery') return true
  return checkSignedLink(tokenHash, type, exp, sig, authLinkSecret()) === 'valid'
}
