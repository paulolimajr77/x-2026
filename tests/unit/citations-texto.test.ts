import { describe, expect, it } from 'vitest'
import { plainText } from '@/components/inbox/CitationsButton'

describe('trecho na janela "Fontes"', () => {
  it('sai sem os sinais de Markdown, com o texto inteiro', () => {
    expect(
      plainText('## Preços\n**Limpeza**: 40 € ([ver](https://x.pt))\n> só `avaliação` 2 * 3'),
    ).toBe('Preços\nLimpeza: 40 € (ver)\nsó avaliação 2 * 3')
  })
})
