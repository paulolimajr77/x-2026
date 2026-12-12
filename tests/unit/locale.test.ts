import { describe, expect, it } from 'vitest'
import { LOCALES, localeFromAcceptLanguage } from '@/i18n/locale'

describe('localeFromAcceptLanguage', () => {
  it.each([
    ['pt-PT,pt;q=0.9', 'pt-PT'],
    ['pt-pt', 'pt-PT'],
    ['PT-pt', 'pt-PT'],
    ['en-GB,pt-PT;q=0.8', 'pt-PT'],
    ['pt-BR,pt;q=0.9', 'pt-BR'],
    ['pt', 'pt-BR'],
    ['pt-PT, pt-BR', 'pt-PT'],
    ['pt-BR, pt-PT', 'pt-BR'],
    ['en-US', 'pt-BR'],
  ])('%s -> %s', (header, expected) => {
    expect(localeFromAcceptLanguage(header)).toBe(expected)
  })

  it.each(['', null, '*', 'pt;q=0.1, en'])('%j cai no padrão pt-BR sem erro', (header) => {
    expect(localeFromAcceptLanguage(header)).toBe('pt-BR')
  })

  it('cabeçalho gigante não lança erro e devolve um idioma válido', () => {
    for (const header of ['x'.repeat(5000), 'en,'.repeat(2000) + 'pt-PT']) {
      expect(LOCALES).toContain(localeFromAcceptLanguage(header))
    }
  })
})
