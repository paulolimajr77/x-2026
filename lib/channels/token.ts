// Token da URL do webhook do canal: 32 bytes aleatórios; no banco só o sha256 em hex.
import { createHash, randomBytes } from 'node:crypto'

export function hashWebhookToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newWebhookToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashWebhookToken(token) }
}
