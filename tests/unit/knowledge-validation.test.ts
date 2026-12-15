// Regras de entrada da tela de conhecimento (2.12c): nome, texto colado e pergunta do "Testar busca";
// faixas de semelhança; teto de buscas por minuto.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  SEARCH_ORG_LIMIT,
  SEARCH_USER_LIMIT,
  allowSearch,
  resetSearchLimits,
  similarityBand,
} from '@/lib/knowledge/search-test'
import {
  materialNameSchema,
  materialTextSchema,
  searchQuestionSchema,
  TEXT_MAX_CHARS,
} from '@/lib/knowledge/validation'

const issue = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? null : result.error?.issues[0]?.message

describe('nome do material', () => {
  it('2 a 120 caracteres, com espaços das pontas cortados', () => {
    expect(materialNameSchema.safeParse('  Preços  ')).toEqual({ success: true, data: 'Preços' })
    expect(issue(materialNameSchema.safeParse('a'))).toBe('invalidName')
    expect(issue(materialNameSchema.safeParse('   '))).toBe('invalidName')
    expect(materialNameSchema.safeParse('a'.repeat(120)).success).toBe(true)
    expect(issue(materialNameSchema.safeParse('a'.repeat(121)))).toBe('invalidName')
  })
  it('conta caracteres, não unidades: 120 emojis cabem (o banco conta assim)', () => {
    expect(materialNameSchema.safeParse('😀'.repeat(120)).success).toBe(true)
    expect(issue(materialNameSchema.safeParse('😀'.repeat(121)))).toBe('invalidName')
  })
  it('não é texto: recusa número e vazio', () => {
    expect(issue(materialNameSchema.safeParse(42))).toBe('invalidName')
    expect(issue(materialNameSchema.safeParse(undefined))).toBe('invalidName')
  })
})

describe('texto colado', () => {
  it('só espaços ou vazio é recusado', () => {
    expect(issue(materialTextSchema.safeParse('   \n\t '))).toBe('invalidText')
    expect(issue(materialTextSchema.safeParse(''))).toBe('invalidText')
  })
  it('até 50.000 caracteres', () => {
    expect(TEXT_MAX_CHARS).toBe(50_000)
    expect(materialTextSchema.safeParse('a'.repeat(50_000)).success).toBe(true)
    expect(issue(materialTextSchema.safeParse('a'.repeat(50_001)))).toBe('invalidText')
  })
})

describe('pergunta do Testar busca', () => {
  it('2 a 1.000 caracteres', () => {
    expect(issue(searchQuestionSchema.safeParse('a'))).toBe('invalidQuestion')
    expect(searchQuestionSchema.safeParse(' onde estacionar? ').success).toBe(true)
    expect(searchQuestionSchema.safeParse('a'.repeat(1000)).success).toBe(true)
    expect(issue(searchQuestionSchema.safeParse('a'.repeat(1001)))).toBe('invalidQuestion')
  })
})

describe('faixas de semelhança', () => {
  it.each([
    [0.95, 'high'],
    [0.6, 'high'],
    [0.5999, 'medium'],
    [0.4, 'medium'],
    [0.3999, null],
    [-0.2, null],
    [Number.NaN, null],
  ])('%s é %s', (score, band) => {
    expect(similarityBand(score)).toBe(band)
  })
})

describe('teto de buscas por minuto', () => {
  beforeEach(resetSearchLimits)
  it('12 por pessoa e 60 por clínica; passa o minuto, libera', () => {
    expect([SEARCH_USER_LIMIT, SEARCH_ORG_LIMIT]).toEqual([12, 60])
    const t0 = 1_000_000
    for (let i = 0; i < 12; i++) expect(allowSearch('u1', 'o1', t0 + i)).toBe(true)
    expect(allowSearch('u1', 'o1', t0 + 20)).toBe(false)
    // Outra pessoa da mesma clínica ainda pode.
    expect(allowSearch('u2', 'o1', t0 + 20)).toBe(true)
    // Um minuto depois a janela andou.
    expect(allowSearch('u1', 'o1', t0 + 61_000)).toBe(true)
  })
  it('a clínica toda para em 60, mesmo com pessoas diferentes', () => {
    const t0 = 5_000_000
    let allowed = 0
    for (let i = 0; i < 80; i++) if (allowSearch(`u${i}`, 'o1', t0)) allowed++
    expect(allowed).toBe(60)
    // Outra clínica não é afetada.
    expect(allowSearch('x', 'o2', t0)).toBe(true)
  })
  it('a busca recusada não gasta a cota da clínica', () => {
    const t0 = 9_000_000
    for (let i = 0; i < 12; i++) allowSearch('u1', 'o1', t0)
    for (let i = 0; i < 100; i++) allowSearch('u1', 'o1', t0)
    let others = 0
    for (let i = 0; i < 60; i++) if (allowSearch(`n${i}`, 'o1', t0)) others++
    expect(others).toBe(48)
  })
})
