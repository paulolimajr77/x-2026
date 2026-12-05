import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateIntakeToken, hashIntakeToken } from '@/lib/patients/intake'

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

describe('generateIntakeToken', () => {
  it('gera 43 caracteres de base64url, sem =', () => {
    const { token, sha256 } = generateIntakeToken()
    expect(token).toHaveLength(43)
    expect(TOKEN_RE.test(token)).toBe(true)
    expect(token).not.toContain('=')
    expect(sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('sha256 é o SHA-256 em hexadecimal do texto do token', () => {
    const { token, sha256 } = generateIntakeToken()
    expect(sha256).toBe(createHash('sha256').update(token, 'utf8').digest('hex'))
    expect(sha256).toBe(hashIntakeToken(token))
  })

  it('1000 chamadas não repetem token', () => {
    const tokens = new Set<string>()
    for (let i = 0; i < 1000; i++) tokens.add(generateIntakeToken().token)
    expect(tokens.size).toBe(1000)
  })
})

describe('hashIntakeToken', () => {
  it('confere com o hash de createHash', () => {
    const token = 'A'.repeat(43)
    expect(hashIntakeToken(token)).toBe(createHash('sha256').update(token, 'utf8').digest('hex'))
  })

  it('aceita letras, dígitos, _ e -', () => {
    const token = 'ABCabc012_-'.repeat(4).slice(0, 43)
    expect(TOKEN_RE.test(token)).toBe(true)
    expect(hashIntakeToken(token)).toBe(createHash('sha256').update(token, 'utf8').digest('hex'))
  })

  it('recusa tamanho errado, espaço, +, vazio e quebra de linha', () => {
    const token = 'A'.repeat(43)
    expect(hashIntakeToken(token.slice(0, 42))).toBeNull()
    expect(hashIntakeToken(token + 'A')).toBeNull()
    expect(hashIntakeToken(`${token.slice(0, 42)} `)).toBeNull()
    expect(hashIntakeToken(`${token.slice(0, 42)}+`)).toBeNull()
    expect(hashIntakeToken('')).toBeNull()
    expect(hashIntakeToken(`${token}\n`)).toBeNull()
    expect(hashIntakeToken(` ${token}`)).toBeNull()
    expect(hashIntakeToken(`${'a'.repeat(42)}=`)).toBeNull()
  })
})
