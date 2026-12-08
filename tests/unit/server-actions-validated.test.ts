// Toda ação de servidor valida a entrada (1.40, Task 4).
//
// Varre todo arquivo 'use server' de lib/ e, para cada função exportada, exige no CORPO DELA uma
// chamada `.safeParse(` ou `.parse(` (de schema zod; JSON.parse e Date.parse não contam) que
// venha ANTES de qualquer uso de um argumento (uso dentro do próprio parse conta como validado).
// A única saída é EXCEPTIONS, com o motivo, e só para função sem argumento.
// Uso como argumento único de getOrgForWrite(x)/sameUser(x) conta como validado: as duas comparam x
// por igualdade estrita com o valor da sessão e recusam o resto.
// shortcut: não distingue parse da entrada de parse do resultado do banco; separar se virar furo.
// Lê o código com o compilador do TypeScript: comentário e texto de outra função não contam.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/** Função exportada que não valida a entrada: só se não recebe argumento. `arquivo#função` → motivo. */
const EXCEPTIONS: Record<string, string> = {
  'lib/admin/mfa-actions.ts#startMfa': 'sem argumento',
  'lib/auth/actions.ts#logout': 'sem argumento',
  'lib/email/actions.ts#sendTestEmail': 'sem argumento',
}

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const files = readdirSync(join(ROOT, 'lib'), { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => {
    const path = join(ROOT, 'lib', name)
    const text = readFileSync(path, 'utf8')
    return { file: relative(ROOT, path).replaceAll('\\', '/'), text }
  })
  .map(({ file, text }) => ({
    file,
    source: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true),
  }))
  .filter(({ source }) => {
    const first = source.statements[0]
    return (
      !!first &&
      ts.isExpressionStatement(first) &&
      ts.isStringLiteral(first.expression) &&
      first.expression.text === 'use server'
    )
  })

type Action = { key: string; params: string[]; body: ts.Block | undefined }

const bindingNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : bindingNames(el.name)))

const actionsOf = ({ file, source }: { file: string; source: ts.SourceFile }): Action[] =>
  source.statements.flatMap((st): Action[] => {
    const exported = !!ts
      .getModifiers(st as ts.HasModifiers)
      ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    if (!exported) return []
    if (ts.isFunctionDeclaration(st) && st.name)
      return [
        {
          key: `${file}#${st.name.text}`,
          params: st.parameters.flatMap((p) => bindingNames(p.name)),
          body: st.body,
        },
      ]
    // `export const x = async (...) => {}` ou qualquer outra forma: não é aceita sem análise.
    if (ts.isVariableStatement(st))
      return st.declarationList.declarations.map((d) => ({
        key: `${file}#${d.name.getText(source)}`,
        params: ['?'],
        body: undefined,
      }))
    return []
  })
const actions: Action[] = files.flatMap(actionsOf)

const isZodParse = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ['parse', 'safeParse'].includes(node.expression.name.text) &&
  !['JSON', 'Date'].includes(node.expression.expression.getText())

const GUARDS = ['getOrgForWrite', 'sameUser']

/** Por que a ação não passa (null = passa). */
function problem({ params, body }: Action): string | null {
  if (!body) return 'forma de exportação não analisada (não é function com corpo)'
  let firstParse = Infinity
  const parseRanges: [number, number][] = []
  const uses: { name: string; pos: number }[] = []
  const visit = (node: ts.Node) => {
    if (isZodParse(node)) {
      firstParse = Math.min(firstParse, node.getStart())
      parseRanges.push([node.getStart(), node.getEnd()])
    }
    if (ts.isIdentifier(node) && params.includes(node.text)) {
      const parent = node.parent
      const isPropertyName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node)
      const guarded =
        ts.isCallExpression(parent) &&
        parent.arguments.length === 1 &&
        parent.arguments[0] === node &&
        ts.isIdentifier(parent.expression) &&
        GUARDS.includes(parent.expression.text)
      if (!isPropertyName && !guarded) uses.push({ name: node.text, pos: node.getStart() })
    }
    ts.forEachChild(node, visit)
  }
  visit(body)
  const early = uses.find(
    ({ pos }) => pos < firstParse && !parseRanges.some(([a, b]) => pos >= a && pos < b),
  )
  if (!early) return null
  return firstParse === Infinity
    ? 'não chama .safeParse( nem .parse( no corpo'
    : `usa "${early.name}" antes de validar`
}

describe("ações 'use server' validam a entrada (varredura)", () => {
  it('acha os arquivos e as ações (lista vazia é falha)', () => {
    expect(files.length).toBeGreaterThan(0)
    expect(actions.length).toBeGreaterThan(0)
  })

  it('a trava de getOrgForWrite/sameUser não libera outro uso do argumento antes do parse', () => {
    const check = (code: string) =>
      problem(
        actionsOf({
          file: 'x.ts',
          source: ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true),
        })[0],
      )
    const head = 'export async function f(x: string, d: unknown) { '
    expect(check(`${head}await getOrgForWrite(x); S.safeParse(d); use(d) }`)).toBeNull()
    expect(check(`${head}await getOrgForWrite(x); log(x); S.safeParse(d) }`)).toMatch(/"x"/)
    expect(check(`${head}await getOrgForWrite(x, d); S.safeParse(d) }`)).toMatch(/"x"/)
    expect(check(`${head}await sameUser(x); use(d) }`)).toMatch(/não chama/)
    expect(check(`${head}await getOrgForWrite(x) }`)).toBeNull()
  })

  it('exceção só para função sem argumento, e só de ação que existe', () => {
    const byKey = new Map(actions.map((a) => [a.key, a]))
    for (const key of Object.keys(EXCEPTIONS)) {
      expect(byKey.get(key), key).toBeDefined()
      expect(byKey.get(key)!.params, key).toEqual([])
    }
  })

  it.each(actions.filter((a) => !(a.key in EXCEPTIONS)).map((a) => [a.key, a] as const))(
    '%s',
    (_, action) => {
      if (action.params.length === 0) expect.fail('sem argumento: pôr em EXCEPTIONS com o motivo')
      expect(problem(action)).toBeNull()
    },
  )
})
