import { defineConfig, devices } from '@playwright/test'
import { DEFAULT_OUTBOX_FILE } from './lib/email/outbox-path'

// porta própria dos testes, para não colidir com um `pnpm dev` aberto. Outra worktree, com o
// seu próprio banco, escolhe outra porta por E2E_PORT.
const PORT = Number(process.env.E2E_PORT || 3100)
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
    env: {
      SITE_URL: BASE_URL,
      E2E_UI_PLAYGROUND: 'true',
      // E-mail nos testes: nada sai pela internet; as mensagens vão para um arquivo.
      EMAIL_TRANSPORT: 'log',
      // O CI sobe o app com `pnpm start` (NODE_ENV=production): sem isto o modo log é recusado.
      EMAIL_ALLOW_LOG_IN_PRODUCTION: '1',
      EMAIL_OUTBOX_FILE: process.env.EMAIL_OUTBOX_FILE ?? DEFAULT_OUTBOX_FILE,
      // Contatos FALSOS de "Ajuda e suporte", só dos testes.
      SUPPORT_EMAIL: 'suporte@teste.local',
      SUPPORT_WHATSAPP: '+351 912 000 000',
      // Chave de cifragem FALSA, só dos testes (32 bytes em base64).
      APP_ENCRYPTION_KEY: 'dGVzdGUtZTJlLWNoYXZlLWZhbHNhLTMyLWJ5dGVzISE=',
    },
  },
})
