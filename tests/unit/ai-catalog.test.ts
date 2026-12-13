import { describe, expect, it } from 'vitest'
import { AI_KEY_PAGE, AI_PROVIDERS } from '@/lib/ai/catalog'

describe('"Onde obter a chave" (desenho B4IaChavesAdicionar)', () => {
  it('cada provedor conhecido aponta para a página de chaves do próprio site, em https', () => {
    for (const provider of AI_PROVIDERS.filter((p) => p !== 'custom')) {
      const url = new URL(AI_KEY_PAGE[provider] ?? '')
      expect(url.protocol).toBe('https:')
      expect(url.hostname).toMatch(new RegExp(`${provider === 'google' ? 'google' : provider}\\.`))
    }
  })

  it('endereço próprio não tem página', () => {
    expect(AI_KEY_PAGE.custom).toBeNull()
  })
})
