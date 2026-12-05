// "Para quem é": quais perfis servem a cada tipo de colaborador (o banco confere de novo).
import { describe, expect, it } from 'vitest'
import {
  keepRoleOnTypeChange,
  rolesForType,
  ROLE_AUDIENCES,
  selectedRole,
} from '@/lib/team/role-fit'

const roles = [
  { id: 'admin', audience: 'both' as const, isProtected: true },
  { id: 'recepcao', audience: 'administrative' as const, isProtected: false },
  { id: 'medico', audience: 'health_professional' as const, isProtected: false },
  { id: 'geral', audience: 'both' as const, isProtected: false },
]
const ids = (list: { id: string }[]) => list.map((r) => r.id)

describe('rolesForType', () => {
  it('os três públicos são esses', () => {
    expect([...ROLE_AUDIENCES]).toEqual(['administrative', 'health_professional', 'both'])
  })

  it('administrativo: o dele, os "ambos" e o protegido, na ordem recebida', () => {
    expect(ids(rolesForType(roles, 'administrative'))).toEqual(['admin', 'recepcao', 'geral'])
  })

  it('profissional de saúde: o dele, os "ambos" e o protegido', () => {
    expect(ids(rolesForType(roles, 'health_professional'))).toEqual(['admin', 'medico', 'geral'])
  })

  it('o protegido entra sempre, mesmo com público de um tipo só', () => {
    const odd = [{ id: 'x', audience: 'administrative' as const, isProtected: true }]
    expect(ids(rolesForType(odd, 'health_professional'))).toEqual(['x'])
  })

  it('nenhum compatível: lista vazia', () => {
    expect(rolesForType([roles[1]], 'health_professional')).toEqual([])
  })
})

describe('keepRoleOnTypeChange', () => {
  it('"ambos" fica para qualquer tipo', () => {
    expect(keepRoleOnTypeChange('both', 'administrative')).toBe(true)
    expect(keepRoleOnTypeChange('both', 'health_professional')).toBe(true)
  })

  it('o do mesmo tipo fica; o do outro tipo sai', () => {
    expect(keepRoleOnTypeChange('administrative', 'administrative')).toBe(true)
    expect(keepRoleOnTypeChange('administrative', 'health_professional')).toBe(false)
    expect(keepRoleOnTypeChange('health_professional', 'administrative')).toBe(false)
  })
})

describe('selectedRole', () => {
  const options = [{ id: 'admin' }, { id: 'recepcao' }]

  it('mantém o perfil que continua na lista', () => {
    expect(selectedRole('recepcao', options)).toBe('recepcao')
  })

  // Mudou em outra aba: sem isto a tela passaria a mostrar (e enviar) o primeiro da lista.
  it('perfil que saiu da lista volta a "escolha um perfil"', () => {
    expect(selectedRole('medico', options)).toBe('')
    expect(selectedRole('', options)).toBe('')
  })
})
