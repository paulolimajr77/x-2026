import { describe, expect, it } from 'vitest'
import { formatPhone, normalizePhone } from '@/lib/patients/phone'

describe('telefone', () => {
  it('número nacional vira E.164 com o país da clínica', () => {
    expect(normalizePhone('(11) 96123-4567', 'BR')).toBe('+5511961234567')
    expect(normalizePhone('912 345 678', 'PT')).toBe('+351912345678')
  })

  it('número com + vale o país do próprio número', () => {
    expect(normalizePhone('+55 11 96123-4567', 'PT')).toBe('+5511961234567')
    expect(normalizePhone('+351 912 345 678', 'BR')).toBe('+351912345678')
  })

  it.each(['123', '', '   ', 'abc', '912 345 678 ramal', '+999 1'])('recusa %j', (raw) => {
    expect(normalizePhone(raw, 'BR')).toBeNull()
  })

  it('formata no formato nacional de quem é o número', () => {
    expect(formatPhone('+351912345678')).toBe('912 345 678')
    expect(formatPhone('+5511961234567')).toBe('(11) 96123-4567')
  })

  it('o que não reconhece volta como veio', () => {
    expect(formatPhone('+999')).toBe('+999')
  })
})
