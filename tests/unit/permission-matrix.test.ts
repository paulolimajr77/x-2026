// Matriz de perfis (tela): as mesmas regras de dependência, alcance e nível que o banco aplica.
import { describe, expect, it } from 'vitest'
import { PERMISSION_AREAS, PERMISSION_KEYS, type PermissionKey } from '@/lib/permissions/catalog'
import {
  areaSummary,
  duplicateState,
  fromRows,
  fullState,
  grantedAreas,
  keysOfArea,
  limitsDependents,
  lockReason,
  maxScope,
  setLevel,
  setScope,
  toGrants,
  toggle,
  type GrantState,
} from '@/lib/permissions/matrix'

const on = (...keys: PermissionKey[]) =>
  keys.reduce<GrantState>((state, key) => toggle(state, key, true), {})
const nobody = new Map<PermissionKey, unknown>()

describe('toggle', () => {
  it('desligar patients.finance_view tira patients.finance_edit', () => {
    const state = on('patients.finance_view', 'patients.finance_edit', 'patients.view')
    expect(Object.keys(toggle(state, 'patients.finance_view', false))).toEqual(['patients.view'])
  })

  it('desligar agenda.view tira as 12 de Agenda (com a do preço e a da cortesia, 1.32, a do perdão, 1.34, e a de marcar sem pagamento, 1.35)', () => {
    const state = on(...keysOfArea('agenda'), 'patients.view')
    expect(areaSummary(state, 'agenda')).toEqual({ granted: 12, total: 12 })
    expect(Object.keys(toggle(state, 'agenda.view', false))).toEqual(['patients.view'])
  })

  it('cortesia depende de marcar: desligar agenda.create tira agenda.courtesy', () => {
    const state = on('agenda.view', 'agenda.create', 'agenda.courtesy')
    expect(state).toHaveProperty('agenda.courtesy')
    expect(Object.keys(toggle(state, 'agenda.create', false))).toEqual(['agenda.view'])
  })

  it('desligar em cadeia: ver agentes leva editar e publicar', () => {
    const state = on(
      'ai_channels.agents_view',
      'ai_channels.agents_edit',
      'ai_channels.agents_publish',
    )
    expect(toggle(state, 'ai_channels.agents_view', false)).toEqual({})
  })

  it('ligar patients.finance_edit sem patients.finance_view não muda nada', () => {
    const state = on('patients.view')
    expect(toggle(state, 'patients.finance_edit', true)).toEqual(state)
  })

  it('ligar agenda.view usa o alcance de toda a equipe', () => {
    expect(on('agenda.view')).toEqual({ 'agenda.view': { scope: 'team' } })
  })

  it('ligar agenda.change_status usa o maior nível', () => {
    expect(on('agenda.view', 'agenda.change_status')['agenda.change_status']).toEqual({
      scope: 'team',
      level: 'free',
    })
  })

  it('ligar o que já está ligado não desfaz a escolha de alcance', () => {
    const state = setScope(on('agenda.view'), 'agenda.view', 'own')
    expect(toggle(state, 'agenda.view', true)).toEqual(state)
  })

  it('dependência "só os meus": a dependente já nasce "só os meus" (o banco recusa o contrário)', () => {
    const state = setScope(on('agenda.view'), 'agenda.view', 'own')
    expect(toggle(state, 'agenda.create', true)['agenda.create']).toEqual({ scope: 'own' })
    expect(maxScope(state, 'agenda.create')).toBe('own')
  })

  it('não altera o estado recebido', () => {
    const state = on('agenda.view')
    const copy = structuredClone(state)
    toggle(state, 'agenda.view', false)
    setScope(state, 'agenda.view', 'own')
    expect(state).toEqual(copy)
  })
})

describe('alcance e nível', () => {
  it('estreitar a dependência estreita as dependentes com alcance', () => {
    const state = on('agenda.view', 'agenda.create', 'agenda.change_status')
    const own = setScope(state, 'agenda.view', 'own')
    expect(own).toEqual({
      'agenda.view': { scope: 'own' },
      'agenda.create': { scope: 'own' },
      'agenda.change_status': { scope: 'own', level: 'free' },
    })
    // Voltar a dependência para a equipe não alarga ninguém sozinho.
    expect(setScope(own, 'agenda.view', 'team')['agenda.create']).toEqual({ scope: 'own' })
  })

  it('dependente não passa para a equipe com a dependência "só os meus"', () => {
    const state = setScope(on('agenda.view', 'agenda.create'), 'agenda.view', 'own')
    expect(setScope(state, 'agenda.create', 'team')).toEqual(state)
  })

  it('alcance de quem não está ligado, ou não tem alcance, não muda nada', () => {
    const state = on('patients.view', 'patients.create')
    expect(setScope(state, 'agenda.view', 'own')).toEqual(state)
    expect(setScope(state, 'patients.create', 'own')).toEqual(state)
  })

  it('pacientes: nasce "toda a equipe" e passa a "só os meus"; as dependentes não têm alcance', () => {
    const state = on('patients.view', 'patients.create', 'patients.edit')
    expect(state['patients.view']).toEqual({ scope: 'team' })
    const own = setScope(state, 'patients.view', 'own')
    expect(own).toEqual({
      'patients.view': { scope: 'own' },
      'patients.create': {},
      'patients.edit': {},
    })
    expect(limitsDependents(own, 'patients.view')).toBe(false)
  })

  it('limitsDependents: só quando há dependente ligada que também tem alcance', () => {
    expect(limitsDependents(on('agenda.view'), 'agenda.view')).toBe(false)
    expect(limitsDependents(on('agenda.view', 'agenda.create'), 'agenda.view')).toBe(true)
    const records = on('patients.records_view', 'patients.records_edit')
    expect(limitsDependents(records, 'patients.records_view')).toBe(false)
  })

  it('nível: escolher liga, "sem acesso" desliga, o alcance fica', () => {
    const state = setScope(on('agenda.view'), 'agenda.view', 'own')
    const via = setLevel(state, 'agenda.change_status', 'via_record')
    expect(via['agenda.change_status']).toEqual({ scope: 'own', level: 'via_record' })
    expect(setLevel(via, 'agenda.change_status', 'free')['agenda.change_status']).toEqual({
      scope: 'own',
      level: 'free',
    })
    expect(setLevel(via, 'agenda.change_status', 'none')).toEqual(state)
  })

  it('nível sem a dependência, ou fora da lista, não muda nada', () => {
    expect(setLevel({}, 'agenda.change_status', 'free')).toEqual({})
    const state = on('agenda.view')
    expect(setLevel(state, 'agenda.change_status', 'qualquer')).toEqual(state)
  })
})

describe('contagens', () => {
  it('areaSummary de Agenda só com agenda.view', () => {
    expect(areaSummary(on('agenda.view'), 'agenda')).toEqual({ granted: 1, total: 12 })
  })

  it('grantedAreas conta áreas, não permissões', () => {
    expect(grantedAreas(on('agenda.view', 'agenda.create', 'patients.view'))).toBe(2)
    expect(grantedAreas({})).toBe(0)
    expect(grantedAreas(fullState())).toBe(PERMISSION_AREAS.length)
  })

  it('fullState tem tudo, com alcance da equipe e o maior nível', () => {
    const full = fullState()
    expect(Object.keys(full)).toEqual(PERMISSION_KEYS)
    expect(full['agenda.change_status']).toEqual({ scope: 'team', level: 'free' })
    expect(full['patients.view']).toEqual({ scope: 'team' })
    expect(full['patients.create']).toEqual({})
  })
})

describe('chaves fora da matriz (só o administrador gerencia equipe e perfis)', () => {
  it('roles_edit, roles_view e team_manage não aparecem nem contam; team_view continua', () => {
    const keys = keysOfArea('clinic_settings')
    expect(keys).not.toContain('clinic_settings.roles_edit')
    expect(keys).not.toContain('clinic_settings.roles_view')
    expect(keys).not.toContain('clinic_settings.team_manage')
    expect(keys).toContain('clinic_settings.team_view')
    expect(areaSummary(fullState(), 'clinic_settings')).toEqual({ granted: 15, total: 15 })
  })

  it('perfil que já a tem é salvo sem perdê-la', () => {
    const state = fromRows([
      { permission_key: 'clinic_settings.roles_view', scope: null, level: null },
      { permission_key: 'clinic_settings.roles_edit', scope: null, level: null },
    ])
    expect(toGrants(state).map((g) => g.key)).toEqual([
      'clinic_settings.roles_view',
      'clinic_settings.roles_edit',
    ])
    expect(areaSummary(state, 'clinic_settings').granted).toBe(0)
    expect(toGrants(toggle(state, 'clinic_settings.roles_view', false))).toEqual([])
    const team = fromRows([
      { permission_key: 'clinic_settings.team_view', scope: null, level: null },
      { permission_key: 'clinic_settings.team_manage', scope: null, level: null },
    ])
    expect(toGrants(team).map((g) => g.key)).toEqual([
      'clinic_settings.team_view',
      'clinic_settings.team_manage',
    ])
  })

  it('não vai na cópia, nem conta como restrita deixada de fora', () => {
    const copy = duplicateState(
      fullState(),
      new Map(PERMISSION_KEYS.map((key) => [key, true] as const)),
    )
    expect(copy.state['clinic_settings.roles_edit']).toBeUndefined()
    expect(copy.state['clinic_settings.roles_view']).toBeUndefined()
    expect(copy.state['clinic_settings.team_manage']).toBeUndefined()
    expect(copy.state['clinic_settings.team_view']).toBeDefined()
    expect(copy.dropped).toEqual([])
    const withoutMine = duplicateState(fullState(), new Map()).dropped
    for (const off of [
      'clinic_settings.roles_edit',
      'clinic_settings.roles_view',
      'clinic_settings.team_manage',
    ]) {
      expect(withoutMine).not.toContain(off)
    }
  })
})

describe('lockReason', () => {
  it('restrita para quem não a tem', () => {
    expect(lockReason('system.import', {}, nobody)).toEqual({ kind: 'restricted' })
  })

  it('restrita para quem a tem: vale a dependência', () => {
    const mine = new Map<PermissionKey, unknown>([['clinic_settings.team_manage', true]])
    expect(lockReason('clinic_settings.team_manage', {}, mine)).toEqual({
      kind: 'dependency',
      needs: ['clinic_settings.team_view'],
    })
    expect(
      lockReason('clinic_settings.team_manage', on('clinic_settings.team_view'), mine),
    ).toBeNull()
  })

  it('dependência em cadeia: lista tudo o que falta, na ordem do catálogo', () => {
    expect(lockReason('ai_channels.agents_publish', {}, nobody)).toEqual({
      kind: 'dependency',
      needs: ['ai_channels.agents_view', 'ai_channels.agents_edit'],
    })
  })

  it('sem trava quando não depende de nada nem é restrita', () => {
    expect(lockReason('agenda.view', {}, nobody)).toBeNull()
  })
})

describe('ida e volta com o banco', () => {
  it('fromRows e toGrants preservam alcance e nível, na ordem do catálogo', () => {
    const state = fromRows([
      { permission_key: 'patients.view', scope: 'own', level: null },
      { permission_key: 'agenda.change_status', scope: 'own', level: 'via_record' },
      { permission_key: 'agenda.view', scope: 'team', level: null },
      { permission_key: 'chave.desconhecida', scope: null, level: null },
    ])
    expect(toGrants(state)).toEqual([
      { key: 'agenda.view', scope: 'team' },
      { key: 'agenda.change_status', scope: 'own', level: 'via_record' },
      { key: 'patients.view', scope: 'own' },
    ])
  })

  it('duplicar deixa de fora as restritas que o usuário não tem', () => {
    const source = on('clinic_settings.team_view', 'patients.view')
    source['system.subscription_manage'] = {}
    source['system.import'] = {}
    const mine = new Map<PermissionKey, unknown>([['system.import', true]])
    const copy = duplicateState(source, mine)
    expect(copy.dropped).toEqual(['system.subscription_manage'])
    expect(Object.keys(copy.state).sort()).toEqual(
      ['clinic_settings.team_view', 'patients.view', 'system.import'].sort(),
    )
  })
})
