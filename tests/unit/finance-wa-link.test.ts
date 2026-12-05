import { describe, expect, it } from 'vitest'
import { waChatLink, waLink } from '@/lib/finance/wa-link'

describe('waLink', () => {
  it('monta o link com os dígitos do telefone e o texto codificado', () => {
    expect(waLink('+351912345678', 'Olá, Ana!')).toBe(
      'https://wa.me/351912345678?text=Ol%C3%A1%2C%20Ana!',
    )
  })

  it('codifica quebra de linha, espaço e símbolos', () => {
    expect(waLink('+5511987654321', 'Linha 1\nLinha 2 & 50%')).toBe(
      'https://wa.me/5511987654321?text=Linha%201%0ALinha%202%20%26%2050%25',
    )
  })

  it('recusa telefone fora do padrão E.164', () => {
    for (const phone of ['351912345678', '+0912345678', '+35191', '+351 912 345 678']) {
      expect(() => waLink(phone, 'Olá')).toThrow('invalid_phone')
    }
  })

  it('recusa texto vazio ou só com espaços', () => {
    expect(() => waLink('+351912345678', '')).toThrow('empty_text')
    expect(() => waLink('+351912345678', '   ')).toThrow('empty_text')
  })
})

describe('waChatLink', () => {
  it('abre a conversa sem texto e recusa telefone fora do padrão', () => {
    expect(waChatLink('+351912345678')).toBe('https://wa.me/351912345678')
    expect(() => waChatLink('912345678')).toThrow('invalid_phone')
  })
})
