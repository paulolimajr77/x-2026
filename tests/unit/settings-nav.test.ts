import { describe, expect, it } from 'vitest'
import type { ModuleKey } from '@/lib/modules/catalog'
import { PERMISSIONS, type PermissionKey } from '@/lib/permissions/catalog'
import {
  SETTINGS_GROUPS,
  SETTINGS_NAV,
  settingsMenuGroups,
  visibleSettingsGroups,
} from '@/lib/settings-nav'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const AI: ModuleKey[] = ['ai_agent', 'internal_assistant', 'ai_records']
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
      'payments',
      'appearance',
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
    expect(flat(settingsMenuGroups(all, true)).slice(-3)).toEqual([
      'appearance',
      'myProfile',
      'import',
    ])
    const only = settingsMenuGroups((k) => k === 'clinic_settings.team_view')
    expect(only.map((x) => x.group)).toEqual(['clinic', 'account'])
    expect(flat(only)).toEqual(['team', 'myProfile'])
  })

  it('sem nenhuma permissão de Configurações não há submenu (chega-se pelo menu do usuário)', () => {
    expect(settingsMenuGroups(none)).toEqual([])
  })

  it('"Inteligência artificial" some sem módulo de IA', () => {
    expect(flat(visibleSettingsGroups(all, true))).not.toContain('ai')
    expect(flat(visibleSettingsGroups(all, true, (m) => !AI.includes(m)))).not.toContain('ai')
    expect(flat(settingsMenuGroups(all, true))).not.toContain('ai')
  })

  it.each(AI)('com o módulo %s o item aparece e os demais não mudam', (module) => {
    const has = (m: ModuleKey) => m === module
    const shown = flat(settingsMenuGroups(all, true, has))
    expect(shown).toContain('ai')
    expect(shown.filter((k) => k !== 'ai')).toEqual(flat(settingsMenuGroups(all, true)))
    expect(flat(visibleSettingsGroups(all, true, has))).toContain('ai')
  })

  it('com módulo mas sem agents_view o item não aparece', () => {
    const can = (k: PermissionKey) => k !== 'ai_channels.agents_view'
    expect(flat(visibleSettingsGroups(can, true, () => true))).not.toContain('ai')
  })

  it('o item de IA é da Clínica, pede agents_view e um dos três módulos', () => {
    const item = SETTINGS_NAV.find((i) => i.key === 'ai')
    expect(item).toMatchObject({
      href: '/configuracoes/ia',
      labelKey: 'settingsNav.ai',
      permission: 'ai_channels.agents_view',
      group: 'clinic',
    })
    expect([...(item?.modules ?? [])].sort()).toEqual([...AI].sort())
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
