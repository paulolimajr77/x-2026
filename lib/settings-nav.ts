// Menu interno de Configurações (doc 12 §35). O grupo "Modelos" só ganha itens nas Ondas 2 e 3.
// Esconder o item é só conforto: cada página confere de novo no servidor e o banco aplica a RLS.
import { visibleNav, type NavItem } from '@/lib/nav'
import type { PermissionKey } from '@/lib/permissions/catalog'

export type SettingsNavGroup = 'clinic' | 'templates' | 'account'

export type SettingsNavItem = {
  key: string
  href: string
  /** Chave do texto em messages/*.json (ex.: 'settingsNav.profile'). */
  labelKey: string
  /** Basta UMA das permissões para o item aparecer. */
  permission: NavItem['permission'] & {}
  group: SettingsNavGroup
}

export const SETTINGS_GROUPS: readonly SettingsNavGroup[] = ['clinic', 'templates', 'account']

export const SETTINGS_NAV: readonly SettingsNavItem[] = [
  {
    key: 'profile',
    href: '/configuracoes',
    labelKey: 'settingsNav.profile',
    permission: 'clinic_settings.profile_view',
    group: 'clinic',
  },
  {
    key: 'team',
    href: '/configuracoes/equipe',
    labelKey: 'settingsNav.team',
    permission: 'clinic_settings.team_view',
    group: 'clinic',
  },
  {
    key: 'roles',
    href: '/configuracoes/perfis',
    labelKey: 'settingsNav.roles',
    permission: 'clinic_settings.roles_view',
    group: 'clinic',
  },
  {
    key: 'services',
    href: '/configuracoes/servicos',
    labelKey: 'settingsNav.services',
    permission: 'clinic_settings.services_view',
    group: 'clinic',
  },
  {
    key: 'rooms',
    href: '/configuracoes/salas',
    labelKey: 'settingsNav.rooms',
    permission: 'clinic_settings.rooms_view',
    group: 'clinic',
  },
  {
    key: 'hours',
    href: '/configuracoes/horarios',
    labelKey: 'settingsNav.hours',
    permission: 'clinic_settings.hours_view',
    group: 'clinic',
  },
  {
    key: 'payments',
    href: '/configuracoes/pagamentos',
    labelKey: 'settingsNav.payments',
    permission: 'clinic_settings.payment_methods_view',
    group: 'clinic',
  },
  {
    key: 'appearance',
    href: '/configuracoes/aparencia',
    labelKey: 'settingsNav.appearance',
    // Vale para a equipe toda: a mesma permissão de editar os dados da clínica.
    permission: 'clinic_settings.profile_edit',
    group: 'account',
  },
  {
    key: 'import',
    href: '/configuracoes/importar',
    labelKey: 'settingsNav.import',
    permission: 'system.import',
    group: 'account',
  },
]

/** Todas as permissões que o menu consulta (sem repetir). */
export const settingsNavPermissions = (): PermissionKey[] => [
  ...new Set(
    SETTINGS_NAV.flatMap((i) => (typeof i.permission === 'string' ? [i.permission] : i.permission)),
  ),
]

/** Grupos com pelo menos um item visível, na ordem do desenho. Grupo sem item some. */
export function visibleSettingsGroups(
  can: (key: PermissionKey) => boolean,
): { group: SettingsNavGroup; items: SettingsNavItem[] }[] {
  const shown = visibleNav(SETTINGS_NAV, can, () => true)
  return SETTINGS_GROUPS.map((group) => ({
    group,
    items: shown.filter((i) => i.group === group),
  })).filter((g) => g.items.length > 0)
}
