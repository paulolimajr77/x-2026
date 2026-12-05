// Perfis de acesso: validação do formulário e tradução dos erros do banco.
import { describe, expect, it } from 'vitest'
import { copyName, mapRoleDbError, parseRoleForm, roleSchema } from '@/lib/roles/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const parse = (values: Record<string, string>) =>
  roleSchema.safeParse(parseRoleForm(form({ audience: 'both', ...values })))
const codes = (values: Record<string, string>) =>
  parse(values).error?.issues.map((i) => `${String(i.path[0])}:${i.message}`)

describe('formulário do perfil', () => {
  const grants = JSON.stringify([{ key: 'agenda.view', scope: 'team' }, { key: 'patients.view' }])

  it('aceita nome, descrição e permissões, aparando os textos', () => {
    expect(parse({ name: '  Recepção ', description: '  ', grants }).data).toEqual({
      name: 'Recepção',
      description: '',
      audience: 'both',
      grants: [{ key: 'agenda.view', scope: 'team' }, { key: 'patients.view' }],
    })
  })

  it('"Para quem é": só os três públicos, e é obrigatório', () => {
    for (const audience of ['administrative', 'health_professional', 'both']) {
      expect(parse({ name: 'ok', grants, audience }).data?.audience).toBe(audience)
    }
    expect(codes({ name: 'ok', grants, audience: 'todos' })).toEqual(['audience:invalidValue'])
    expect(codes({ name: 'ok', grants, audience: '' })).toEqual(['audience:invalidValue'])
  })

  it('nome de 1 a 80 e descrição até 280', () => {
    expect(codes({ name: '   ', grants })).toEqual(['name:nameRequired'])
    expect(codes({ name: 'a'.repeat(81), grants })).toEqual(['name:tooLong'])
    expect(parse({ name: 'a'.repeat(80), description: 'b'.repeat(280), grants }).success).toBe(true)
    expect(codes({ name: 'ok', description: 'b'.repeat(281), grants })).toEqual([
      'description:tooLong',
    ])
  })

  it('permissões: só chaves do catálogo, sem repetir, em JSON válido', () => {
    for (const bad of [
      'nada',
      '{}',
      JSON.stringify([{ key: 'x.y' }]),
      JSON.stringify([{ key: 'agenda.view', scope: 'tudo' }]),
      JSON.stringify([{ key: 'patients.view' }, { key: 'patients.view' }]),
    ]) {
      expect(codes({ name: 'ok', grants: bad }), bad).toBeDefined()
    }
  })

  it('o nome da cópia cabe em 80 letras', () => {
    expect(copyName('Recepção', '(cópia)')).toBe('Recepção (cópia)')
    const long = copyName('a'.repeat(80), '(cópia)')
    expect(long).toHaveLength(80)
    expect(long.endsWith(' (cópia)')).toBe(true)
  })
})

describe('erros do banco', () => {
  const known = [
    'forbidden',
    'role_not_found',
    'protected_role',
    'role_name_taken',
    'role_in_use',
    'restricted_permission',
    'permission_dependency',
    'invalid_value',
    'invalid_grants',
    'invalid_scope',
    'invalid_level',
    'role_audience_in_use',
    'role_protected',
  ]

  it('cada erro conhecido tem texto nas duas línguas', () => {
    for (const message of known) {
      const key = mapRoleDbError({ message })
      expect(key, message).not.toBe('generic')
      for (const messages of [ptBR, ptPT]) {
        expect((messages.roles.errors as Record<string, string>)[key], key).toBeTruthy()
      }
    }
  })

  it('desconhecido vira generic', () => {
    expect(mapRoleDbError({ message: 'qualquer coisa' })).toBe('generic')
    expect(mapRoleDbError({})).toBe('generic')
  })
})
