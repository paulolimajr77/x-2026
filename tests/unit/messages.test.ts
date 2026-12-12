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

  it('a ficha tem nome para todo estado de marcação', () => {
    const states = ['scheduled', 'done', 'cancelled', 'no_show', 'pending_payment']
    for (const messages of [ptBR, ptPT]) {
      const record = (messages as { patients: { record: Record<string, unknown> } }).patients.record
      for (const state of states) expect(record[`status_${state}`], `status_${state}`).toBeTruthy()
    }
  })

  it('pt-PT não usa palavras do português do Brasil', () => {
    // admin.* é sempre pt-BR (AdminLocale); chaves terminadas em .BR são texto do Brasil de propósito.
    const banned = [
      'você',
      'vocês',
      'salvar',
      'salvando',
      'salvo',
      'cadastro',
      'cadastrar',
      'cadastrado',
      'equipe',
      'senha',
      'excluir',
      'excluído',
      'excluída',
      'registrado',
      'registrada',
      'registrar',
      'usuário',
      'usuários',
      'tela',
      'celular',
      'arquivo',
      'agendar',
    ]
    const regex = new RegExp(`(?<!\\p{L})(${banned.join('|')})(?!\\p{L})`, 'iu')
    const leaves = (node: object, prefix = ''): [string, string][] =>
      Object.entries(node).flatMap(([key, value]) =>
        typeof value === 'object' && value !== null
          ? leaves(value, `${prefix}${key}.`)
          : [[`${prefix}${key}`, String(value)] as [string, string]],
      )
    const culprits = leaves(ptPT)
      .filter(([key]) => !key.startsWith('admin.') && !key.endsWith('.BR'))
      .filter(([, text]) => regex.test(text))
      .map(([key]) => key)
    expect(culprits).toEqual([])
  })

  it('definem o título da página inicial', () => {
    expect(keysOf(ptBR)).toContain('home.title')
  })
})
