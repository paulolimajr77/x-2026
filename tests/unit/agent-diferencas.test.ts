// Comparar versões do agente: a linha mudada aparece como saída e entrada; o resto fica.
import { describe, expect, it } from 'vitest'
import { diffArr, diffLines } from '@/lib/ai/agents/diferencas'

describe('diffLines', () => {
  it('mantém o que não mudou e marca a linha trocada', () => {
    expect(diffLines('Olá.\nResponde de forma formal.', 'Olá.\nResponde com simpatia.')).toEqual([
      { kind: 'ctx', text: 'Olá.' },
      { kind: 'del', text: 'Responde de forma formal.' },
      { kind: 'add', text: 'Responde com simpatia.' },
    ])
  })

  it('textos iguais: só contexto', () => {
    expect(diffLines('a\nb', 'a\nb').every((l) => l.kind === 'ctx')).toBe(true)
  })

  it('acima do teto: tudo trocado, sem calcular', () => {
    const long = Array.from({ length: 601 }, (_, i) => `l${i}`).join('\n')
    expect(diffLines(long, 'x')).toEqual([
      { kind: 'del', text: long },
      { kind: 'add', text: 'x' },
    ])
  })
})

it('diffArr: o que entrou e o que saiu', () => {
  expect(diffArr(['a', 'b'], ['b', 'c'])).toEqual({ added: ['c'], removed: ['a'] })
})
