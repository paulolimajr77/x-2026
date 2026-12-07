// 1.32-A: com o cookie de sessão HttpOnly, o navegador não lê a sessão por JavaScript.
// Nenhum arquivo de app/, components/ ou lib/ pode criar cliente do Supabase no navegador.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...files(full))
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(full)
  }
  return out
}

describe('sem cliente do Supabase no navegador', () => {
  it('ninguém importa createBrowserClient nem lib/supabase/browser', () => {
    const offenders = ['app', 'components', 'lib']
      .flatMap((d) => files(join(process.cwd(), d)))
      .filter((f) => {
        const src = readFileSync(f, 'utf8')
        return /createBrowserClient|supabase\/browser/.test(src)
      })
    expect(offenders).toEqual([])
  })
})
