// SÓ SERVIDOR. Cifra segredos (chave do Resend; na 2.6, chaves BYOK) com AES-256-GCM.
// Formato: v1.<iv>.<tag>.<dados>, tudo em base64url. IV aleatório de 12 bytes a cada cifragem.
// A chave mestra (APP_ENCRYPTION_KEY) tem 32 bytes em base64 e nunca vai ao banco.
// `context` (opcional) entra como dado autenticado: o texto cifrado de um dono (ex.: a chave de
// uma clínica) não abre se for copiado para a linha de outro. Não fica gravado no resultado: quem
// decifra tem de informar o mesmo. Sem contexto, o resultado é o de sempre.
import 'server-only'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BYTES = 16

function keyBytes(keyB64: string): Buffer {
  const key = Buffer.from(keyB64 ?? '', 'base64')
  if (key.length !== 32) throw new Error('invalid_encryption_key')
  return key
}

// Contexto vazio é igual a nenhum para o GCM: quem passou um por engano precisa saber.
function contextBytes(context: string | undefined): Buffer | null {
  if (context === undefined) return null
  if (context === '') throw new Error('invalid_context')
  return Buffer.from(context, 'utf8')
}

export function encryptSecret(plain: string, keyB64: string, context?: string): string {
  const key = keyBytes(keyB64)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const aad = contextBytes(context)
  if (aad) cipher.setAAD(aad)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv, tag, data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.')
}

export function decryptSecret(payload: string, keyB64: string, context?: string): string {
  const key = keyBytes(keyB64)
  const parts = payload.split('.')
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('invalid_ciphertext')
  const iv = Buffer.from(parts[1], 'base64url')
  const tag = Buffer.from(parts[2], 'base64url')
  const data = Buffer.from(parts[3], 'base64url')
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('invalid_ciphertext')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  const aad = contextBytes(context)
  if (aad) decipher.setAAD(aad)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}
