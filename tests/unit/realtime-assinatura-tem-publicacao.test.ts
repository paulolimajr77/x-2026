// Porte do Deskcomm (realtime-assinatura-tem-publicacao): canal em tabela fora da publicação
// `supabase_realtime` sobe, responde SUBSCRIBED e nunca entrega nada. Aqui a publicação sai das
// migrations (o Clinic-AI não tem baseline). Não há dívida: a lista nasce vazia.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? files(full) : [full]
  })

/** Reproduz, na ordem, os add/drop que o SQL faz na publicação (incluindo o laço por array). */
function publicationOf(sql: string): Set<string> {
  const tables = new Set<string>()
  const events: { at: number; drop: boolean; names: string[] }[] = []
  for (const m of sql.matchAll(/foreach\s+t\s+in\s+array\s+array\[(.*?)\]([\s\S]*?)end loop/g)) {
    if (!/alter publication supabase_realtime add table/i.test(m[2]!)) continue
    events.push({
      at: m.index,
      drop: false,
      names: [...m[1]!.matchAll(/'(\w+)'/g)].map((n) => n[1]!),
    })
  }
  for (const m of sql.matchAll(
    /alter publication supabase_realtime (add|drop) table public\.(\w+)/g,
  ))
    events.push({ at: m.index, drop: m[1] === 'drop', names: [m[2]!] })
  for (const e of events.sort((a, b) => a.at - b.at))
    for (const name of e.names) {
      if (e.drop) tables.delete(name)
      else tables.add(name)
    }
  return tables
}

const publication = () =>
  publicationOf(
    readdirSync('supabase/migrations')
      .sort()
      .map((f) => readFileSync(join('supabase/migrations', f), 'utf8'))
      .join('\n'),
  )

function subscribedInCode(): string[] {
  return ['app', 'components', 'hooks', 'lib']
    .flatMap((d) => files(d))
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => {
      const source = readFileSync(f, 'utf8')
      if (!/postgres_changes|postgresChanges|useRealtimeChannel/.test(source)) return []
      return [...source.matchAll(/table:\s*['"](\w+)['"]/g)].map(
        (m) => `${m[1]} em ${relative('.', f)}`,
      )
    })
}

describe('realtime: assinatura sem publicação nunca recebe evento', () => {
  it('o extrator lê o corpo do laço e os add/drop avulsos (controle sobre SQL sintético)', () => {
    const synthetic = `
      foreach t in array array['a','b'] loop
        execute format('alter publication supabase_realtime add table public.%I', t);
      end loop;
      foreach t in array array['so_rls'] loop
        execute format('alter table public.%I enable row level security', t);
      end loop;
      alter publication supabase_realtime add table public.c;
      alter publication supabase_realtime drop table public.b;
    `
    expect([...publicationOf(synthetic)].sort()).toEqual(['a', 'c'])
  })

  it('a publicação das migrations é exatamente channels, conversations, knowledge_sources e messages', () => {
    expect([...publication()].sort()).toEqual([
      'channels',
      'conversations',
      'knowledge_sources',
      'messages',
    ])
  })

  it('nenhuma assinatura aponta para tabela fora da publicação', () => {
    const published = publication()
    const outside = subscribedInCode().filter((s) => !published.has(s.split(' ')[0]!))
    expect(outside).toEqual([])
  })
})
