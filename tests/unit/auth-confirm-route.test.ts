// 1.32-F: o endereço antigo /auth/confirm leva à página intermediária com o prazo e a assinatura
// do link (exp e sig); sem eles, a troca de senha e a entrada cairiam sempre em "expirou".
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/origin', () => ({ canonicalOrigin: () => 'https://c.pt' }))

import { NextRequest } from 'next/server'
import { GET } from '@/app/auth/confirm/route'

describe('/auth/confirm (endereço antigo)', () => {
  it('repassa exp e sig', () => {
    const sig = 'a'.repeat(64)
    const res = GET(
      new NextRequest(
        `https://c.pt/auth/confirm?token_hash=abc&type=recovery&exp=1800000000&sig=${sig}`,
      ),
    )
    const to = new URL(res.headers.get('location') ?? '')
    expect(to.pathname).toBe('/auth/accept')
    expect(to.searchParams.get('exp')).toBe('1800000000')
    expect(to.searchParams.get('sig')).toBe(sig)
  })

  it('corta valores longos demais', () => {
    const res = GET(
      new NextRequest(
        `https://c.pt/auth/confirm?token_hash=abc&type=recovery&exp=${'9'.repeat(50)}&sig=${'b'.repeat(500)}`,
      ),
    )
    const to = new URL(res.headers.get('location') ?? '')
    expect((to.searchParams.get('exp') ?? '').length).toBeLessThanOrEqual(12)
    expect((to.searchParams.get('sig') ?? '').length).toBeLessThanOrEqual(64)
  })
})
