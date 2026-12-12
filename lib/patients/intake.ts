// Token do link de anamnese: 32 bytes aleatórios em base64url; o banco guarda só o SHA-256.
import { createHash, randomBytes } from 'node:crypto'

/** Versão do texto de consentimento mostrado no formulário público; sobe quando o jurídico revisar. */
export const INTAKE_CONSENT_VERSION = 'provisorio-1'

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

export function generateIntakeToken(): { token: string; sha256: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, sha256: sha256Hex(token) }
}

export function hashIntakeToken(token: string): string | null {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null
  return sha256Hex(token)
}
