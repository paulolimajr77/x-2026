import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTypescript from 'eslint-config-next/typescript'
import prettier from 'eslint-config-prettier/flat'
import { defineConfig, globalIgnores } from 'eslint/config'

// O cliente do Supabase vem tipado pelo esquema; o genérico sem tipo esconde coluna errada.
const supabaseClientImport = {
  name: '@supabase/supabase-js',
  importNames: ['SupabaseClient'],
  message: 'use `AppSupabaseClient` de `@/lib/supabase/types`',
}

// Cast duplo esconde erro de tipo; data e número formatados só em lib/dates.ts e lib/money.ts.
// O flat config troca a regra inteira entre blocos: por isso cada bloco repete o que vale nele.
const doubleCast = {
  selector:
    "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type='TSUnknownKeyword']",
  message: 'cast duplo esconde erro de tipo',
}
const localeFormat = [
  {
    selector:
      "NewExpression[callee.object.name='Intl'][callee.property.name=/^(DateTimeFormat|NumberFormat|RelativeTimeFormat)$/]",
    message: 'use `lib/dates.ts` ou `lib/money.ts`',
  },
  {
    selector: 'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]',
    message: 'use `lib/dates.ts` ou `lib/money.ts`',
  },
]
const appCode = ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}']
const formatHome = ['lib/dates.ts', 'lib/money.ts', 'components/ui/**']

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
            supabaseClientImport,
          ],
        },
      ],
    },
  },
  {
    files: ['lib/**/*.{ts,tsx}'],
    ignores: ['lib/supabase/**'],
    rules: {
      'no-restricted-imports': ['error', { paths: [supabaseClientImport] }],
    },
  },
  {
    files: appCode,
    ignores: ['lib/supabase/**'],
    rules: { 'no-restricted-syntax': ['error', doubleCast] },
  },
  {
    files: appCode,
    ignores: ['lib/supabase/**', ...formatHome],
    rules: { 'no-restricted-syntax': ['error', doubleCast, ...localeFormat] },
  },
  {
    files: ['lib/supabase/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', ...localeFormat] },
  },
  {
    // Arquivo grande se divide por responsabilidade. Isentos: shadcn, tipos gerados e dado.
    files: appCode,
    ignores: ['components/ui/**', 'lib/supabase/database.types.ts', 'lib/permissions/catalog.ts'],
    rules: { 'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }] },
  },
  {
    // exceções de 08/12: a lista só diminui
    files: [
      'components/agenda/time-grid.tsx',
      'components/patients/patient-form.tsx',
      'components/sales/sale-panel.tsx',
      'lib/patients/actions.ts',
    ],
    rules: { 'max-lines': 'off' },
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
