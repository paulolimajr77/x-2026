import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
      // `server-only` lança erro fora do servidor do Next; nos testes vira um módulo vazio.
      'server-only': fileURLToPath(new URL('./tests/unit/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    // só os testes unitários: E2E é do Playwright
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
})
