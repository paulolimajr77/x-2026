// Pontos de IA da tela de Fornecedores: o ponto sem chamador aparece "Em breve", sem escolha de
// modelo (2.0r, P6; ORDENS 5). Quando uma tarefa passa a chamar o ponto, o teste obriga a tirá-lo da lista.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AI_POINTS, PONTOS_SEM_CHAMADOR } from '@/lib/ai/points'

const walk = (path: string): string[] =>
  statSync(path).isDirectory() ? readdirSync(path).flatMap((n) => walk(join(path, n))) : [path]

const fontes = () =>
  ['lib', 'workers']
    .flatMap((dir) => walk(join(process.cwd(), dir)))
    .filter(
      (f) =>
        /\.tsx?$/.test(f) &&
        !/database\.types/.test(f) &&
        !/lib[\\/]ai[\\/]points\.ts$/.test(f) &&
        !/lib[\\/]ai[\\/]call\.ts$/.test(f),
    )
    .map((f) => readFileSync(f, 'utf8'))

/** Chamador de verdade: `point:`/`purpose:` ou o ponto passado ao resolvedor (não só o nome em texto). */
const temChamador = (ponto: string, texto: string[]): boolean => {
  const nome = new RegExp(
    `\\b(?:point|purpose)\\s*:\\s*['"]${ponto}['"]|resolve\\w*\\([^)]*['"]${ponto}['"]`,
  )
  return texto.some((t) => nome.test(t))
}

it('a lista só tem pontos que existem, sem repetir', () => {
  expect(new Set(PONTOS_SEM_CHAMADOR).size).toBe(PONTOS_SEM_CHAMADOR.length)
  for (const p of PONTOS_SEM_CHAMADOR) expect(AI_POINTS).toContain(p)
})

it('os 10 pontos da varredura de 16/12 estão na lista', () => {
  expect([...PONTOS_SEM_CHAMADOR].sort()).toEqual(
    [
      'audio_transcribe',
      'image_describe',
      'followup_turn',
      'conversation_classify',
      'memory_summarize',
      'improve_judge',
      'improve_distill',
      'assistant',
      'records_draft',
      'records_transcribe',
    ].sort(),
  )
})

it('todo ponto fora da lista tem chamador; o da lista não tem (quem o liga tira da lista)', () => {
  const texto = fontes()
  for (const ponto of AI_POINTS) {
    const sem = (PONTOS_SEM_CHAMADOR as readonly string[]).includes(ponto)
    expect(
      temChamador(ponto, texto),
      `${ponto}: ${sem ? 'já tem chamador, tire da lista' : 'sem chamador'}`,
    ).toBe(!sem)
  }
})

it('sabotagem: chamador novo no código derruba a lista; o nome solto em texto não conta', () => {
  expect(temChamador('assistant', ["const m = { role: 'assistant' }"])).toBe(false)
  expect(temChamador('assistant', ["callMetered(db, { point: 'assistant' })"])).toBe(true)
  expect(temChamador('kb_index', ["embedTexts(c, { purpose: 'kb_index' })"])).toBe(true)
  expect(temChamador('kb_index', ["resolveFamily(db, org, 'kb_index')"])).toBe(true)
})

it('a busca no conhecimento roda no turno do agente: kb_search não é mais "só no teste"', () => {
  expect(PONTOS_SEM_CHAMADOR).not.toContain('kb_search')
  expect(AI_POINTS).toContain('kb_search')
})
