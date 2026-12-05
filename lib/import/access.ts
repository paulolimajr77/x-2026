// Quem pode importar pacientes. Além de system.import e patients.create, é preciso ver os
// pacientes de TODA A EQUIPE: a conferência de duplicados responde sobre qualquer paciente da
// clínica, e para quem só vê os próprios isso revelaria quem ele não pode ver. O banco recusa
// de novo. Módulo puro.
import type { PermissionKey, PermissionScope } from '@/lib/permissions/catalog'

type Grants = ReadonlyMap<PermissionKey, { scope: PermissionScope }>

export function importAllowed(
  scopeOf: (key: PermissionKey) => PermissionScope | null | undefined,
): boolean {
  return (
    Boolean(scopeOf('system.import')) &&
    Boolean(scopeOf('patients.create')) &&
    scopeOf('patients.view') === 'team'
  )
}

export const canImport = (grants: Grants) => importAllowed((key) => grants.get(key)?.scope)

/** O "pode ver" dos menus: igual às permissões, menos "Importar dados", que pede o conjunto. */
export const menuCan = (grants: Grants) => (key: PermissionKey) =>
  key === 'system.import' ? canImport(grants) : grants.has(key)
