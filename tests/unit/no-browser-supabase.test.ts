// 1.32-A: com o cookie de sessão HttpOnly, o navegador não lê a sessão por JavaScript.
// Nenhum arquivo de app/, components/, hooks/ ou lib/ cria cliente do Supabase no navegador.
// ÚNICA exceção (2.4r1, decisão A do dono): lib/supabase/browser.ts, só para o Realtime.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const EXCEPTION = 'lib/supabase/browser.ts'

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...files(full))
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(full)
  }
  return out
}

// Quem importa o cliente de navegador, pelo apelido (`@/lib/supabase/browser`) ou por caminho
// relativo de dentro de lib/supabase (`./browser`).
const IMPORTS_BROWSER = /(supabase\/|from\s+['"]\.\.?\/)browser['"]/

const sources = ['app', 'components', 'hooks', 'lib']
  .flatMap((d) => files(join(process.cwd(), d)))
  .map((f) => ({
    path: relative(process.cwd(), f).replaceAll('\\', '/'),
    code: readFileSync(f, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/.*$/gm, ''),
  }))

// `.from(`, `.rpc(`, `.auth`, `.storage`, `.functions`, `.schema(`: qualquer uso que não seja
// canal. `.channel(`, `.removeChannel(` e `.realtime` são permitidos.
const DATA_OR_SESSION = /\.(from|rpc|schema)\s*(<[^>]*>)?\(|\.(auth|storage|functions)\b/

describe('sem cliente do Supabase no navegador (só o Realtime)', () => {
  it('só lib/supabase/browser.ts cria cliente de navegador', () => {
    const offenders = sources
      .filter((s) => s.path !== EXCEPTION && /createBrowserClient/.test(s.code))
      .map((s) => s.path)
    expect(offenders).toEqual([])
  })

  it('quem usa lib/supabase/browser só usa o Realtime (sem dado e sem auth)', () => {
    const users = sources.filter((s) => s.path === EXCEPTION || IMPORTS_BROWSER.test(s.code))
    expect(users.map((s) => s.path)).toContain(EXCEPTION)
    // `Array.from(` e afins não são do Supabase.
    const offenders = users
      .filter((s) => DATA_OR_SESSION.test(s.code.replace(/\b(Array|Object|Buffer)\.from/g, '')))
      .map((s) => s.path)
    expect(offenders).toEqual([])
  })

  it('o padrão pega o import por apelido e o relativo (controle)', () => {
    for (const bad of [
      `from '@/lib/supabase/browser'`,
      `from './browser'`,
      `from "../browser"`,
      `import('@/lib/supabase/browser')`,
    ])
      expect(IMPORTS_BROWSER.test(bad), bad).toBe(true)
    expect(IMPORTS_BROWSER.test(`from '@/lib/auth/browser-info'`)).toBe(false)
  })

  it('o padrão pega dado e sessão e deixa passar canal (controle)', () => {
    for (const bad of [
      `sb.from('patients')`,
      `sb.rpc('x')`,
      `sb.auth.getSession()`,
      `sb.storage.from('a')`,
      `sb.schema('app')`,
    ])
      expect(DATA_OR_SESSION.test(bad), bad).toBe(true)
    for (const ok of [`sb.channel('a')`, `sb.removeChannel(c)`, `sb.realtime.setAuth(t)`])
      expect(DATA_OR_SESSION.test(ok), ok).toBe(false)
  })
})
