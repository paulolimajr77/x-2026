// E2E_PORT serve a quem roda os E2E em outra worktree, com banco próprio. Sem SUPABASE_DB_URL os
// helpers cairiam no banco principal e escreveriam nele: o playwright.config tem de recusar.
import { afterEach, describe, expect, it, vi } from 'vitest'

const OTHER_DB = 'postgresql://postgres:postgres@127.0.0.1:55322/postgres'

async function load(env: { E2E_PORT?: string; SUPABASE_DB_URL?: string }) {
  vi.stubEnv('E2E_PORT', env.E2E_PORT)
  vi.stubEnv('SUPABASE_DB_URL', env.SUPABASE_DB_URL)
  vi.resetModules()
  return (await import('../../playwright.config')).default
}

describe('porta do app nos E2E', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('sem E2E_PORT usa 3100, com ou sem SUPABASE_DB_URL (é o caso do CI)', async () => {
    expect((await load({})).use?.baseURL).toBe('http://localhost:3100')
    expect((await load({ SUPABASE_DB_URL: OTHER_DB })).use?.baseURL).toBe('http://localhost:3100')
  })

  it('com E2E_PORT e SUPABASE_DB_URL usa a porta pedida', async () => {
    const config = await load({ E2E_PORT: '3200', SUPABASE_DB_URL: OTHER_DB })
    expect(config.use?.baseURL).toBe('http://localhost:3200')
  })

  it.each([undefined, '', '   '])('recusa E2E_PORT sem SUPABASE_DB_URL (%j)', async (url) => {
    await expect(load({ E2E_PORT: '3200', SUPABASE_DB_URL: url })).rejects.toThrow(
      /SUPABASE_DB_URL/,
    )
  })

  it.each(['', 'abc', '32a0', '3200.5', '-1', '0', '70000', ' 3200'])(
    'recusa E2E_PORT que não é porta (%j)',
    async (port) => {
      await expect(load({ E2E_PORT: port, SUPABASE_DB_URL: OTHER_DB })).rejects.toThrow(
        /E2E_PORT.*número/,
      )
    },
  )
})
