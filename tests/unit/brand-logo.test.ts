// O ícone do produto aparece com no máximo 76 px (cartão de entrada): o arquivo precisa ser
// pequeno e ter definição para telas de alta densidade (3x).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const file = readFileSync(new URL('../../components/brand/logo-icone.webp', import.meta.url))

/** Largura e altura de um WebP com canal alfa (cabeçalho VP8X). */
function size(webp: Buffer) {
  expect(webp.toString('ascii', 12, 16)).toBe('VP8X')
  return { width: webp.readUIntLE(24, 3) + 1, height: webp.readUIntLE(27, 3) + 1 }
}

describe('ícone do produto', () => {
  it('pesa pouco', () => {
    expect(file.length).toBeLessThan(20_000)
  })

  it('é quadrado e cobre 76 px em tela 3x, sem sobra', () => {
    const { width, height } = size(file)
    expect(width).toBe(height)
    expect(width).toBeGreaterThanOrEqual(76 * 3)
    expect(width).toBeLessThanOrEqual(256)
  })
})
