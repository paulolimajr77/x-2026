// Assinatura do atendente no texto que vai ao canal (porte de lib/messaging/assinatura.ts do
// Deskcomm). O histórico guarda sem assinatura: aqui só se monta o texto enviado.
import { fc, test } from '@fast-check/vitest'
import { describe, expect, it } from 'vitest'
import { signText } from '@/lib/channels/signature'

describe('signText', () => {
  it('põe o nome em negrito na linha de cima, com as iniciais maiúsculas', () => {
    expect(signText('rita da silva', 'Olá!')).toBe('*Rita Da Silva*\nOlá!')
  })

  it.each([null, undefined, '', '   ', '*', ' * * ', '\n'])('sem nome (%j) não assina', (name) => {
    expect(signText(name, 'Olá!')).toBe('Olá!')
  })

  it('nome com quebra de linha ou asterisco não quebra a formatação', () => {
    expect(signText('Ana\n*Maria*', 'Olá!')).toBe('*Ana Maria*\nOlá!')
  })

  it('texto vazio não ganha uma linha de nome solta', () => {
    expect(signText('Rita', '')).toBe('')
  })

  const name = fc.option(fc.string({ unit: 'binary', maxLength: 60 }), { nil: null })
  const text = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 300 }),
    fc.constantFrom('*Rita*\nOlá', 'a\n\nb', '👩‍⚕️ até já', '*negrito* no começo'),
  )

  test.prop([name, text])(
    'o texto original sai inteiro e a assinatura entra uma vez só',
    (n, t) => {
      const signed = signText(n, t)
      expect(signed.endsWith(t)).toBe(true)
      expect(signText(n, signed)).toBe(signed)
      if (signed !== t)
        expect(signed.slice(0, signed.length - t.length)).toMatch(/^\*[^*\r\n]+\*\n$/)
    },
  )
})
