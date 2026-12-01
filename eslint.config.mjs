import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTypescript from 'eslint-config-next/typescript'
import prettier from 'eslint-config-prettier/flat'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  prettier,
  {
    // Telas e componentes checam permissão e módulo por lib/auth/guards (que registra o
    // resolvedor da clínica ativa). A chave de serviço nunca chega a tela nem componente.
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: '@/lib/permissions/check', message: 'Importe de @/lib/auth/guards.' },
            { name: '@/lib/modules/check', message: 'Importe de @/lib/auth/guards.' },
            {
              name: '@/lib/supabase/admin',
              message: 'Chave de serviço: só em lib/ (servidor), nunca em tela ou componente.',
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'dist/**',
    'coverage/**',
    'next-env.d.ts',
    'playwright-report/**',
    'test-results/**',
    'blob-report/**',
    // documentação e referências locais
    'docs/**',
    'UAICare-Demo/**',
    '.superpowers/**',
  ]),
])
