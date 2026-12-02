// Menu lateral da área logada. O que aparece depende da permissão (quem pode ver a tela) e
// do módulo comercial da clínica. Esconder o item é só conforto: a página confere de novo no
// servidor (requirePermission / requireModule) e o banco aplica a RLS.
import type { ModuleKey } from '@/lib/modules/catalog'
import type { PermissionKey } from '@/lib/permissions/catalog'

export type NavGroup = 'main' | 'care' | 'business' | 'ai' | 'settings'

/** Ordem dos grupos no menu (o grupo "main" não tem título). */
export const NAV_GROUPS: readonly NavGroup[] = ['main', 'care', 'business', 'ai', 'settings']

export type NavItem = {
  key: string
  href: string
  /** Chave do texto em messages/*.json (ex.: 'nav.agenda'). */
  labelKey: string
  /** Basta UMA das permissões para o item aparecer. Sem permissão: sempre aparece. */
  permission?: PermissionKey | readonly PermissionKey[]
  module?: ModuleKey
  group?: NavGroup
}

const REPORTS = [
  'reports.finance',
  'reports.appointments',
  'reports.delinquency',
  'reports.operational',
  'reports.leads',
  'reports.invoices',
] as const satisfies readonly PermissionKey[]

const SETTINGS = [
  'clinic_settings.profile_view',
  'clinic_settings.team_view',
  'clinic_settings.roles_view',
  'clinic_settings.services_view',
  'clinic_settings.rooms_view',
  'clinic_settings.payment_methods_view',
  'clinic_settings.hours_view',
  'system.import',
] as const satisfies readonly PermissionKey[]

export const NAV: NavItem[] = [
  { key: 'home', href: '/', labelKey: 'nav.home', group: 'main' },
  {
    key: 'agenda',
    href: '/agenda',
    labelKey: 'nav.agenda',
    permission: 'agenda.view',
    group: 'main',
  },
  {
    key: 'conversations',
    href: '/conversas',
    labelKey: 'nav.conversations',
    permission: 'ai_channels.conversations_view',
    group: 'main',
  },
  {
    key: 'patients',
    href: '/pacientes',
    labelKey: 'nav.patients',
    permission: 'patients.view',
    group: 'care',
  },
  { key: 'leads', href: '/leads', labelKey: 'nav.leads', permission: 'leads.view', group: 'care' },
  {
    key: 'sales',
    href: '/vendas',
    labelKey: 'nav.sales',
    permission: 'sales.view',
    group: 'business',
  },
  {
    key: 'finance',
    href: '/financeiro',
    labelKey: 'nav.finance',
    permission: 'finance.view',
    group: 'business',
  },
  {
    key: 'reports',
    href: '/relatorios',
    labelKey: 'nav.reports',
    permission: REPORTS,
    group: 'business',
  },
  {
    key: 'agents',
    href: '/ia/agentes',
    labelKey: 'nav.agents',
    permission: 'ai_channels.agents_view',
    module: 'ai_agent',
    group: 'ai',
  },
  {
    key: 'flows',
    href: '/ia/fluxos',
    labelKey: 'nav.flows',
    permission: 'automations.settings_view',
    module: 'ai_agent',
    group: 'ai',
  },
  {
    key: 'knowledge',
    href: '/ia/base-de-conhecimento',
    labelKey: 'nav.knowledge',
    permission: 'ai_channels.agents_view',
    module: 'ai_agent',
    group: 'ai',
  },
  {
    key: 'channels',
    href: '/ia/canais',
    labelKey: 'nav.channels',
    permission: ['ai_channels.channels_connect', 'ai_channels.channels_disconnect'],
    module: 'ai_agent',
    group: 'ai',
  },
  {
    key: 'settings',
    href: '/configuracoes',
    labelKey: 'nav.settings',
    permission: SETTINGS,
    group: 'settings',
  },
]

type Gated = Pick<NavItem, 'permission' | 'module'>

const asList = (p: NavItem['permission']): readonly PermissionKey[] =>
  p === undefined ? [] : typeof p === 'string' ? [p] : p

/** Itens que o usuário pode ver, na ordem original. */
export function visibleNav<T extends Gated>(
  items: readonly T[],
  can: (key: PermissionKey) => boolean,
  has: (module: ModuleKey) => boolean,
): T[] {
  return items.filter((item) => {
    if (item.module && !has(item.module)) return false
    const needed = asList(item.permission)
    return needed.length === 0 || needed.some(can)
  })
}

/** Todas as permissões que o menu consulta (sem repetir), para checar de uma vez só. */
export function neededPermissions(items: readonly Gated[]): PermissionKey[] {
  return [...new Set(items.flatMap((i) => asList(i.permission)))]
}

/** Módulos que o menu consulta (sem repetir). */
export function neededModules(items: readonly Gated[]): ModuleKey[] {
  return [...new Set(items.flatMap((i) => (i.module ? [i.module] : [])))]
}
