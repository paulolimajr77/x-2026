import { describe, expect, it } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const keysOf = (node: object, prefix = ''): string[] =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? keysOf(value, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  )

describe('mensagens de tela', () => {
  it('pt-BR e pt-PT têm exatamente as mesmas chaves', () => {
    expect(keysOf(ptPT).sort()).toEqual(keysOf(ptBR).sort())
  })

  it('pt-PT usa o vocabulário combinado: "paciente" (não "utente") e "permitir" (não "liberar")', () => {
    expect(JSON.stringify(ptPT)).not.toMatch(/utente/i)
    expect(JSON.stringify(ptPT)).not.toMatch(/\bliber(a|á|e)/i)
  })

  it('definem o título da página inicial', () => {
    expect(keysOf(ptBR)).toContain('home.title')
  })
})
