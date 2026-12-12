import { describe, expect, it } from 'vitest'
import { detectOptOutMarketing } from '@/lib/channels/opt-out'

describe('detectOptOutMarketing', () => {
  it.each([
    'sair',
    'SAIR!',
    ' Parar ',
    'stop',
    'STOP.',
    'Descadastrar',
    'Cancelar  mensagens',
    'cancelar mensagens!!!',
    'Não quero mais mensagens.',
    'nao quero mais mensagens',
    'NÃO QUERO MAIS MENSAGENS',
  ])('"%s" é pedido de saída', (text) => {
    expect(detectOptOutMarketing(text)).toBe(true)
    expect(detectOptOutMarketing(text, 'pt-PT')).toBe(true)
    expect(detectOptOutMarketing(text, 'pt-BR')).toBe(true)
  })

  it.each([
    'quero parar de sentir dor',
    'preciso sair mais cedo amanhã',
    '',
    '   ',
    'sair daqui',
    'não parar',
    'posso cancelar a consulta?',
    'obrigado, vou sair',
  ])('"%s" não é pedido de saída', (text) => {
    expect(detectOptOutMarketing(text)).toBe(false)
  })
})
