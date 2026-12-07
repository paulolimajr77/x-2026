// 1.32-F: em produção o app não sobe sem AUTH_LINK_SECRET (erro claro na subida).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { register } from '@/instrumentation'

describe('subida do servidor', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('produção sem AUTH_LINK_SECRET: erro claro', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('AUTH_LINK_SECRET', '')
    expect(() => register()).toThrow(/AUTH_LINK_SECRET/)
  })

  it('produção com o segredo: sobe', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('AUTH_LINK_SECRET', 'x'.repeat(40))
    expect(() => register()).not.toThrow()
  })

  it('desenvolvimento sem o segredo: sobe (a troca de senha é que falha)', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('AUTH_LINK_SECRET', '')
    expect(() => register()).not.toThrow()
  })
})
