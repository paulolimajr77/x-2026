// Saudação do Início pela hora local da clínica (1.22).
import { describe, expect, it } from 'vitest'
import { greetingKey } from '@/lib/home/greeting'

describe('greetingKey', () => {
  it('antes do meio-dia é Bom dia', () => {
    expect(greetingKey(0)).toBe('morning')
    expect(greetingKey(11)).toBe('morning')
  })

  it('do meio-dia às 17h é Boa tarde', () => {
    expect(greetingKey(12)).toBe('afternoon')
    expect(greetingKey(17)).toBe('afternoon')
  })

  it('das 18h em diante é Boa noite', () => {
    expect(greetingKey(18)).toBe('evening')
    expect(greetingKey(23)).toBe('evening')
  })
})
