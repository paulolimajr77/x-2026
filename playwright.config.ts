import { defineConfig, devices } from '@playwright/test'

// porta própria dos testes, para não colidir com um `pnpm dev` aberto
const PORT = 3100
const BASE_URL = `http://localhost:${PORT}`
const isCI = Boolean(process.env.CI)

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // no CI testa a versão de produção; localmente, o servidor de desenvolvimento
    command: isCI ? `pnpm build && pnpm start --port ${PORT}` : `pnpm dev --port ${PORT}`,
    url: BASE_URL,
    // Atenção: um `pnpm dev` já aberto, sem E2E_UI_PLAYGROUND=true, faz /playground dar 404.
    reuseExistingServer: !isCI,
    timeout: 180_000,
    // origem canônica do site = a do próprio teste (login Google e callback usam SITE_URL)
    env: { SITE_URL: BASE_URL, E2E_UI_PLAYGROUND: 'true' },
  },
})
