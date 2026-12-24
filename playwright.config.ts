import { defineConfig, devices } from '@playwright/test'
import { DEFAULT_OUTBOX_FILE } from './lib/email/outbox-path'

// porta própria dos testes, para não colidir com um `pnpm dev` aberto. Outra worktree, com o
// seu próprio banco, escolhe outra porta por E2E_PORT (sempre junto com SUPABASE_DB_URL).
function e2ePort(): number {
  const raw = process.env.E2E_PORT
  if (raw === undefined) return 3100
  const port = Number(raw)
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    throw new Error(`E2E_PORT tem de ser um número de porta (1 a 65535); veio "${raw}".`)
  }
  if (!process.env.SUPABASE_DB_URL?.trim()) {
    throw new Error(
      'E2E_PORT definido sem SUPABASE_DB_URL: os testes escreveriam no banco principal. ' +
        'Defina SUPABASE_DB_URL com o banco desta worktree.',
    )
  }
  return port
}
const PORT = e2ePort()
const BASE_URL = `http://localhost:${PORT}`
const isCI = Boolean(process.env.CI)
// Chave de cifragem FALSA, só dos testes (32 bytes em base64): a mesma no app e no worker.
const APP_ENCRYPTION_KEY = 'dGVzdGUtZTJlLWNoYXZlLWZhbHNhLTMyLWJ5dGVzISE='
// Saúde do worker da fila: porta própria, longe da do app.
const WORKER_PORT = PORT + 1000
// Storage do Supabase local (os arquivos do Conhecimento, 2.12b/2.12c): o app e o worker o chamam.
const STORAGE_URL =
  process.env.STORAGE_URL ?? `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1`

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
  projects: [
    {
      name: 'chromium',
      testIgnore:
        /(queue-worker|inbox|inbox-control|inbox-media|knowledge|channels-restricted|agent-turn)\.spec/,
      use: { ...devices['Desktop Chrome'] },
    },
    // Depois dos outros: grava um servidor em app.waha_servers, que é do whatsapp-qr.spec.
    {
      name: 'worker',
      testMatch:
        /(queue-worker|inbox|inbox-control|inbox-media|knowledge|channels-restricted|agent-turn)\.spec/,
      dependencies: ['chromium'],
    },
  ],
  webServer: [
    {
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
        // IA de mentira: "Testar" não sai pela internet; só passa chave que começa com "chave-ok".
        AI_TRANSPORT: 'fake',
        // Chave FALSA: só para a tela mostrar a reserva do arquivo do servidor.
        OPENAI_API_KEY: 'reserva-falsa-dos-testes',
        AI_ALLOW_FAKE_IN_PRODUCTION: '1',
        // Contatos FALSOS de "Ajuda e suporte", só dos testes.
        SUPPORT_EMAIL: 'suporte@teste.local',
        SUPPORT_WHATSAPP: '+351 912 000 000',
        APP_ENCRYPTION_KEY,
        STORAGE_URL,
        // Assinatura FALSA do link de troca de senha, só dos testes (1.32-F).
        AUTH_LINK_SECRET: 'segredo-falso-dos-testes-e2e-nao-usar-em-producao',
      },
    },
    {
      // Worker da fila (2.8). Lê o .env.local se existir.
      command: 'pnpm worker:dev',
      url: `http://127.0.0.1:${WORKER_PORT}/healthz`,
      reuseExistingServer: !isCI,
      timeout: 120_000,
      env: {
        WORKER_HEALTH_PORT: String(WORKER_PORT),
        APP_ENCRYPTION_KEY,
        // Sem rede nos testes: o catálogo de modelos não é buscado.
        AI_TRANSPORT: 'fake',
        AI_ALLOW_FAKE_IN_PRODUCTION: '1',
        AGENT_TURN_ENABLED: 'true',
        STORAGE_URL,
        WORKER_DATABASE_URL:
          process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
      },
    },
  ],
})
