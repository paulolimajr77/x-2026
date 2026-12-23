import { describe, expect, it } from 'vitest'
import { nomeDeArquivoLimpo } from '@/lib/messaging/media/nome-de-arquivo'

describe('nomeDeArquivoLimpo', () => {
  it('aceita um nome comum e apara as pontas', () => {
    expect(nomeDeArquivoLimpo('  exame.pdf ')).toBe('exame.pdf')
  })
  it('tira controle e marca de direção de texto', () => {
    expect(nomeDeArquivoLimpo('a\u202Eb\u0000c.pdf')).toBe('abc.pdf')
  })
  it('vazio, só invisível e não-texto não são nome', () => {
    expect(nomeDeArquivoLimpo('\u200e\u200f')).toBeNull()
    expect(nomeDeArquivoLimpo('   ')).toBeNull()
    expect(nomeDeArquivoLimpo(42)).toBeNull()
    expect(nomeDeArquivoLimpo(null)).toBeNull()
  })
  it('corta no teto de 255 caracteres', () => {
    expect(nomeDeArquivoLimpo('x'.repeat(400))).toHaveLength(255)
  })
})
