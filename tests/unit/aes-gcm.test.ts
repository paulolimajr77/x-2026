import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { decryptSecret, encryptSecret } from '@/lib/crypto/aes-gcm'

const key = () => randomBytes(32).toString('base64')

describe('aes-gcm', () => {
  it('ida e volta', () => {
    const k = key()
    const payload = encryptSecret('re_test_123', k)
    expect(payload.startsWith('v1.')).toBe(true)
    expect(payload.split('.')).toHaveLength(4)
    expect(payload).not.toContain('re_test_123')
    expect(decryptSecret(payload, k)).toBe('re_test_123')
  })

  // Mexe num byte de verdade (trocar só o último caractere do base64 pode mexer só nos bits de
  // preenchimento e não mudar nada).
  const flip = (b64url: string, index: number) => {
    const bytes = Buffer.from(b64url, 'base64url')
    bytes[index] ^= 0x01
    return bytes.toString('base64url')
  }

  it('alterar o conteúdo cifrado (último byte) falha', () => {
    const k = key()
    const parts = encryptSecret('re_test_123', k).split('.')
    parts[3] = flip(parts[3], Buffer.from(parts[3], 'base64url').length - 1)
    expect(() => decryptSecret(parts.join('.'), k)).toThrow()
  })

  it('alterar a etiqueta de autenticação falha', () => {
    const k = key()
    const parts = encryptSecret('re_test_123', k).split('.')
    parts[2] = flip(parts[2], 0)
    expect(() => decryptSecret(parts.join('.'), k)).toThrow()
  })

  it('outra chave falha', () => {
    const payload = encryptSecret('re_test_123', key())
    expect(() => decryptSecret(payload, key())).toThrow()
  })

  it('duas cifragens do mesmo texto diferem (IV aleatório)', () => {
    const k = key()
    expect(encryptSecret('igual', k)).not.toBe(encryptSecret('igual', k))
  })

  it('chave que não tem 32 bytes é recusada', () => {
    const short = randomBytes(16).toString('base64')
    expect(() => encryptSecret('x', short)).toThrow('invalid_encryption_key')
    expect(() => decryptSecret('v1.a.b.c', short)).toThrow('invalid_encryption_key')
  })

  it('formato desconhecido falha', () => {
    expect(() => decryptSecret('v2.a.b.c', key())).toThrow()
    expect(() => decryptSecret('lixo', key())).toThrow()
  })
})
