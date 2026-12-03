import { describe, expect, it } from 'vitest'
import { sessionForwardHeaders } from '@/lib/auth/forward-headers'

describe('cabeçalhos repassados ao Supabase', () => {
  const incoming = new Headers({ 'user-agent': 'Navegador X', 'x-real-ip': '10.1.2.3, 10.0.0.1' })

  it('repassa o aparelho de quem pediu', () => {
    expect(sessionForwardHeaders(incoming)).toEqual({ 'user-agent': 'Navegador X' })
  })

  it('o IP só vai do cabeçalho confiável e se for um IP', () => {
    expect(sessionForwardHeaders(incoming, 'X-Real-IP')['x-forwarded-for']).toBe('10.1.2.3')
    const forged = new Headers({ 'x-real-ip': 'abc' })
    expect(sessionForwardHeaders(forged, 'x-real-ip')).toEqual({})
  })
})
