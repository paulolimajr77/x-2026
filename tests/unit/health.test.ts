import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/health/route'

describe('GET /api/health', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('responde ok: true com a versão', async () => {
    vi.stubEnv('APP_VERSION', '1.2.3')
    const res = GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, version: '1.2.3' })
  })

  it('sem APP_VERSION a versão é "dev"', async () => {
    vi.stubEnv('APP_VERSION', '')
    delete process.env.APP_VERSION
    expect(await GET().json()).toEqual({ ok: true, version: 'dev' })
  })
})
