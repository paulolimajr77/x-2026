import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    // só os testes unitários: E2E é do Playwright
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
})
