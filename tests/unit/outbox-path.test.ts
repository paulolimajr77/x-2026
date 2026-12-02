import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_OUTBOX_FILE } from '@/lib/email/outbox-path'

describe('caminho da caixa de saída de teste', () => {
  it('o helper dos E2E usa o mesmo valor do app e do playwright.config', async () => {
    vi.stubEnv('EMAIL_OUTBOX_FILE', '')
    delete process.env.EMAIL_OUTBOX_FILE
    vi.resetModules()
    const helper = await import('../e2e/helpers/outbox')
    expect(helper.OUTBOX_FILE).toBe(DEFAULT_OUTBOX_FILE)
    vi.unstubAllEnvs()
  })
})
