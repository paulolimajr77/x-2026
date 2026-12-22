import { describe, expect, it } from 'vitest'
import { PERMISSIONS, type PermissionKey } from '@/lib/permissions/catalog'
import {
  SETTINGS_GROUPS,
  SETTINGS_NAV,
  settingsMenuGroups,
  visibleSettingsGroups,
} from '@/lib/settings-nav'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const all = () => true
const none = () => false
const flat = (g: ReturnType<typeof settingsMenuGroups>) =>
  g.flatMap((x) => x.items.map((i) => i.key))

describe('menu de Configurações', () => {
  it('com tudo liberado: grupos clinic e account na ordem do desenho', () => {
    const g = visibleSettingsGroups(all, true)
    expect(g.map((x) => x.group)).toEqual(['clinic', 'account'])
    expect(flat(g)).toEqual([
      'profile',
      'team',
      'roles',
      'services',
      'rooms',
      'hours',
      'service',
      'payments',
      'appearance',
      'notifications',
      'import',
    ])
  })

  it('o grupo "Modelos" existe entre Clínica e Conta, mas sem item não aparece', () => {
    expect(SETTINGS_GROUPS).toEqual(['clinic', 'templates', 'account'])
    expect(SETTINGS_NAV.some((i) => i.group === 'templates')).toBe(false)
    expect(visibleSettingsGroups(all).map((x) => x.group)).not.toContain('templates')
    expect(ptBR.settingsNav.groups.templates).toBe('Modelos')
    expect(ptPT.settingsNav.groups.templates).toBe('Modelos')
  })

  it('sem system.import, "Importar dados" some', () => {
    const can = (k: PermissionKey) => k !== 'system.import'
    expect(flat(visibleSettingsGroups(can))).not.toContain('import')
  })

  it('Aparência só aparece a quem pode editar os dados da clínica', () => {
    const can = (k: PermissionKey) => k !== 'clinic_settings.profile_edit'
    expect(flat(visibleSettingsGroups(can))).not.toContain('appearance')
    const only = visibleSettingsGroups((k) => k === 'clinic_settings.profile_edit')
    expect(only.map((x) => x.group)).toEqual(['account'])
    expect(flat(only)).toEqual(['appearance'])
  })

  it('grupo sem nenhum item some', () => {
    const can = (k: PermissionKey) => k === 'clinic_settings.profile_view'
    expect(visibleSettingsGroups(can).map((x) => x.group)).toEqual(['clinic'])
  })

  it('sem nenhuma permissão *_view, o grupo clinic some', () => {
    const can = (k: PermissionKey) => k === 'system.import'
    expect(visibleSettingsGroups(can).map((x) => x.group)).toEqual(['account'])
    expect(visibleSettingsGroups(none)).toEqual([])
  })

  it('Equipe e acessos pede team_view; Perfis de acesso é só do Administrador(a)', () => {
    expect(flat(visibleSettingsGroups((k) => k === 'clinic_settings.team_view'))).toEqual(['team'])
    // roles_view e team_manage não valem: nem com todas as chaves o item aparece sem ser admin
    expect(flat(visibleSettingsGroups(all))).not.toContain('roles')
    expect(
      flat(
        visibleSettingsGroups(
          (k) => k === 'clinic_settings.roles_view' || k === 'clinic_settings.team_manage',
        ),
      ),
    ).toEqual([])
    expect(flat(visibleSettingsGroups(none, true))).toEqual(['roles'])
    expect(flat(settingsMenuGroups(none, true))).toEqual(['roles', 'myProfile'])
  })

  it('"Meu perfil" entra em Conta, depois de Aparência, para quem vê o submenu', () => {
    expect(flat(settingsMenuGroups(all, true)).slice(-4)).toEqual([
      'appearance',
      'myProfile',
      'notifications',
      'import',
    ])
    const only = settingsMenuGroups((k) => k === 'clinic_settings.team_view')
    expect(only.map((x) => x.group)).toEqual(['clinic', 'account'])
    expect(flat(only)).toEqual(['team', 'myProfile'])
  })

  it('sem nenhuma permissão de Configurações não há submenu (chega-se pelo menu do usuário)', () => {
    expect(settingsMenuGroups(none)).toEqual([])
  })

  it('IA saiu de Definições: mora no menu lateral, em Inteligência', () => {
    expect(SETTINGS_NAV.map((i) => i.key)).not.toContain('ai')
    expect(flat(visibleSettingsGroups(all, true, () => true))).not.toContain('ai')
  })

  it('rotas únicas, permissões no catálogo e texto nos dois idiomas', () => {
    expect(new Set(SETTINGS_NAV.map((i) => i.href)).size).toBe(SETTINGS_NAV.length)
    for (const item of SETTINGS_NAV) {
      const perms = Array.isArray(item.permission) ? item.permission : [item.permission]
      for (const p of perms) expect(PERMISSIONS[p as PermissionKey], item.key).toBeDefined()
      const name = item.labelKey.replace(/^settingsNav\./, '')
      expect((ptBR.settingsNav as Record<string, unknown>)[name], item.key).toBeTruthy()
      expect((ptPT.settingsNav as Record<string, unknown>)[name], item.key).toBeTruthy()
    }
    expect(ptBR.settingsNav.groups.clinic).toBeTruthy()
    expect(ptPT.settingsNav.groups.account).toBeTruthy()
  })
})
