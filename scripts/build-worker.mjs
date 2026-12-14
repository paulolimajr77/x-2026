// Junta o worker da fila (workers/agent) num arquivo só: dist/worker.mjs.
import { build } from 'esbuild'

/** `server-only` só existe para o Next: aqui vira nada. O Next em si não entra no worker. */
const serverOnly = {
  name: 'worker-imports',
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^server-only$/ }, () => ({ path: 'server-only', namespace: 'empty' }))
    onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '' }))
    onResolve({ filter: /^next($|\/)/ }, ({ path, importer }) => ({
      errors: [{ text: `o worker não pode usar o Next: ${path} (em ${importer})` }],
    }))
  },
}

await build({
  entryPoints: ['workers/agent/main.ts'],
  outfile: 'dist/worker.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['pg-native'],
  // Dependências em CommonJS (pg) pedem `require` dentro do módulo ES.
  banner: {
    js: "import { createRequire } from 'node:module';const require = createRequire(import.meta.url);",
  },
  plugins: [serverOnly],
  logLevel: 'warning',
})
