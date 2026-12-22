// Menu interno de Configurações (doc 12 §35). O grupo "Modelos" só ganha itens nas Ondas 2 e 3.
// Esconder o item é só conforto: cada página confere de novo no servidor e o banco aplica a RLS.
import type { ModuleKey } from '@/lib/modules/catalog'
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
  /** Só o Administrador(a) da clínica vê o item (a permissão não vale: fica só no tipo). */
  adminOnly?: true
  /** Só com o módulo na clínica: basta UM. */
  modules?: readonly ModuleKey[]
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
    // Sem efeito desde a 1.6-fix2: ver os perfis é só do Administrador(a).
    permission: 'clinic_settings.roles_view',
    adminOnly: true,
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
    key: 'service',
    href: '/configuracoes/atendimento',
    labelKey: 'settingsNav.service',
    permission: 'clinic_settings.hours_edit',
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
    key: 'notifications',
    href: '/configuracoes/notificacoes',
    labelKey: 'settingsNav.notifications',
    // Cada aba confere a sua: "Neste aparelho" (ver conversas) e "Da clínica" (editar a clínica).
    permission: ['ai_channels.conversations_view', 'clinic_settings.hours_edit'],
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

/** Grupos com pelo menos um item visível, na ordem do desenho. Grupo sem item some. */
export function visibleSettingsGroups(
  can: (key: PermissionKey) => boolean,
  isAdmin = false,
  has: (module: ModuleKey) => boolean = () => false,
): { group: SettingsNavGroup; items: SettingsNavItem[] }[] {
  const shown = SETTINGS_NAV.filter(
    (item) =>
      (!item.modules || item.modules.some(has)) &&
      (item.adminOnly ? isAdmin : visibleNav([item], can, () => true).length > 0),
  )
  return SETTINGS_GROUPS.map((group) => ({
    group,
    items: shown.filter((i) => i.group === group),
  })).filter((g) => g.items.length > 0)
}

/** "Meu perfil" vale para todo membro: não depende de permissão nem abre o submenu sozinho. */
export const MY_PROFILE_ITEM = {
  key: 'myProfile',
  href: '/configuracoes/meu-perfil',
  labelKey: 'settingsNav.myProfile',
  group: 'account',
} as const

export type SettingsMenuItem = Omit<SettingsNavItem, 'permission'>

/**
 * O submenu como aparece na tela: os itens liberados e, em Conta, "Meu perfil" (depois de
 * Aparência). Sem nenhuma tela de Configurações liberada não há submenu.
 */
export function settingsMenuGroups(
  can: (key: PermissionKey) => boolean,
  isAdmin = false,
  has?: (module: ModuleKey) => boolean,
): { group: SettingsNavGroup; items: SettingsMenuItem[] }[] {
  const groups: { group: SettingsNavGroup; items: SettingsMenuItem[] }[] = visibleSettingsGroups(
    can,
    isAdmin,
    has,
  )
  if (groups.length === 0) return []
  let account = groups.find((g) => g.group === 'account')
  if (!account) {
    account = { group: 'account', items: [] }
    groups.push(account)
  }
  const after = account.items.findIndex((i) => i.key === 'appearance') + 1
  account.items = [...account.items.slice(0, after), MY_PROFILE_ITEM, ...account.items.slice(after)]
  return groups
}
