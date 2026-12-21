/**
 * Disclosure "assistente virtual" (parte pura). Não existe teste no Deskcomm para isto:
 * este arquivo cobre a comparação normalizada e o prepend, que decidem o gate.
 */
import { describe, expect, it } from 'vitest'

import { bodyContainsDisclosure, prependDisclosure } from '@/lib/agent/guards/disclosure'

const TEMPLATE = '  Sou a Lia, assistente virtual da clínica.  '

describe('bodyContainsDisclosure: ignora caixa e espaços, não ignora o texto', () => {
  it('casa o template mesmo com caixa e espaços diferentes', () => {
    expect(
      bodyContainsDisclosure('Olá!   sou a  LIA,\nassistente   VIRTUAL da clínica.', TEMPLATE),
    ).toBe(true)
  })

  it('não casa um corpo que não traz o disclosure', () => {
    expect(bodyContainsDisclosure('Olá, em que posso ajudar?', TEMPLATE)).toBe(false)
  })

  it('não casa quando o disclosure vem só parcialmente', () => {
    expect(bodyContainsDisclosure('Sou a Lia.', TEMPLATE)).toBe(false)
  })
})

describe('prependDisclosure: o disclosure abre a primeira mensagem', () => {
  it('põe o template aparado, uma linha em branco e o corpo', () => {
    expect(prependDisclosure('Oi, tudo bem?', TEMPLATE)).toBe(
      'Sou a Lia, assistente virtual da clínica.\n\nOi, tudo bem?',
    )
  })

  it('o corpo com prepend passa a conter o disclosure', () => {
    const comPrefixo = prependDisclosure('Qual o melhor horário?', TEMPLATE)
    expect(bodyContainsDisclosure(comPrefixo, TEMPLATE)).toBe(true)
  })
})
