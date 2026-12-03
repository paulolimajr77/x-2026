// Regras das funções de semeadura por módulo (app.seed_org_*), conferidas no TEXTO das migrations.
// O pgTAP não pega um revoke esquecido: no local e no CI as migrations rodam como postgres, cujos
// privilégios padrão já negam EXECUTE; na produção rodam como supabase_admin, sem essa proteção.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../supabase/migrations', import.meta.url))

// Tira os comentários sem se enganar com "--" ou "/*" dentro de texto entre aspas simples.
const stripComments = (sql: string) =>
  sql.replace(/('(?:[^']|'')*')|--[^\n]*|\/\*[\s\S]*?\*\//g, (_all, text?: string) => text ?? ' ')

// Um só parâmetro, uuid, sem padrão: qualquer outra forma seria sobrecarga ou função que o
// despachante não chama.
const ONLY_UUID = /^\s*(?:(?:in\s+)?[a-z_][a-z0-9_]*\s+)?(?:pg_catalog\.)?uuid\s*$/i

function seedModuleProblems(sql: string): string[] {
  const code = stripComments(sql)
  const problems: string[] = []

  if (/\b(?:function|procedure)\s+"?app"?\s*\.\s*"seed_org_/i.test(code)) {
    problems.push('nome de função seed_org_ entre aspas: use só letras minúsculas, números e _')
  }

  const declarations = code.matchAll(
    /\bcreate\s+(?:or\s+replace\s+)?(function|procedure)\s+"?app"?\s*\.\s*(seed_org_\w*)\s*\(([^)]*)\)/gi,
  )
  for (const declaration of declarations) {
    const [, kind, name, args] = declaration
    if (kind.toLowerCase() !== 'function') problems.push(`${name}: tem de ser function`)
    if (!ONLY_UUID.test(args)) {
      problems.push(`${name}: a única assinatura permitida é (p_org uuid), sem sobrecarga`)
    }
    const revoke = new RegExp(
      `\\brevoke\\s+all\\s+on\\s+function\\s+app\\.${name}\\s*\\(\\s*uuid\\s*\\)\\s+` +
        `from\\s+public\\s*,\\s*anon\\s*,\\s*authenticated\\s*,\\s*service_role\\s*;`,
      'i',
    )
    if (!revoke.test(code.slice(declaration.index))) {
      problems.push(
        `${name}: falta, depois da criação, "revoke all on function app.${name}(uuid) ` +
          'from public, anon, authenticated, service_role;"',
      )
    }
  }
  return problems
}

const create = (name: string, args = 'p_org uuid') =>
  `create or replace function app.${name}(${args})\nreturns void language sql as $$ select $$;\n`
const revoke = (name: string) =>
  `revoke all on function app.${name}(uuid) from public, anon, authenticated, service_role;\n`

describe('conferência do texto das funções seed_org_', () => {
  it('aceita função com a assinatura (uuid) e o revoke completo depois dela', () => {
    expect(seedModuleProblems(create('seed_org_x') + revoke('seed_org_x'))).toEqual([])
  })

  it.each([
    ['sem revoke', create('seed_org_x')],
    ['revoke comentado com --', create('seed_org_x') + '-- ' + revoke('seed_org_x')],
    ['revoke dentro de /* */', create('seed_org_x') + `/* ${revoke('seed_org_x')} */`],
    ['revoke de outra função', create('seed_org_x') + revoke('seed_org_y')],
    [
      'revoke sem um dos papéis',
      create('seed_org_x') +
        'revoke all on function app.seed_org_x(uuid) from public, anon, authenticated;\n',
    ],
    // drop + create depois do revoke devolve os privilégios padrão
    ['revoke antes da criação', revoke('seed_org_x') + create('seed_org_x')],
    [
      'sobrecarga com parâmetro a mais',
      create('seed_org_x') + revoke('seed_org_x') + create('seed_org_x', 'p_org uuid, p_n int'),
    ],
    ['outra assinatura', create('seed_org_x', 'p_org text') + revoke('seed_org_x')],
    [
      'parâmetro com padrão',
      create('seed_org_x', 'p_org uuid default null') + revoke('seed_org_x'),
    ],
    [
      'nome entre aspas (escapa da conferência)',
      'create function app."seed_org_X"(p_org uuid) returns void language sql as $$ select $$;',
    ],
  ])('recusa: %s', (_caso, sql) => {
    expect(seedModuleProblems(sql)).not.toEqual([])
  })

  it('não confunde "--" dentro de texto com comentário', () => {
    expect(seedModuleProblems(`select '--', '/*';\n` + create('seed_org_x'))).not.toEqual([])
  })
})

describe('migrations do repositório', () => {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql'))
  const read = (f: string) => readFileSync(`${MIGRATIONS_DIR}/${f}`, 'utf8')

  it('a conferência enxerga as funções de módulo (não passa por vazio)', () => {
    const all = files.map(read).join('\n')
    for (const name of ['appearance', 'clinic_profile', 'hours', 'patients']) {
      expect(all).toContain(`function app.seed_org_${name}(`)
    }
  })

  it('toda função seed_org_ tem assinatura (uuid), sem sobrecarga, e o revoke no mesmo arquivo', () => {
    const problems = files.flatMap((f) => seedModuleProblems(read(f)).map((p) => `${f}: ${p}`))
    expect(problems).toEqual([])
  })
})
