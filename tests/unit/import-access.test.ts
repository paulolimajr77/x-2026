import { describe, expect, it } from 'vitest'
import { canImport, menuCan } from '@/lib/import/access'
import type { PermissionGrant } from '@/lib/permissions/check'
import type { PermissionKey } from '@/lib/permissions/catalog'
import { visibleSettingsGroups } from '@/lib/settings-nav'

type Entry = [PermissionKey, PermissionGrant]
const grant = (key: PermissionKey, scope: 'own' | 'team' = 'team'): Entry => [
  key,
  { scope, level: null },
]
const full = [grant('system.import'), grant('patients.create'), grant('patients.view')]
const items = (grants: Map<PermissionKey, PermissionGrant>) =>
  visibleSettingsGroups(menuCan(grants)).flatMap((g) => g.items.map((i) => i.key))

describe('quem pode importar', () => {
  it('precisa de system.import, patients.create e ver os pacientes de toda a equipe', () => {
    expect(canImport(new Map(full))).toBe(true)
    expect(items(new Map(full))).toContain('import')
  })

  it.each<[string, Entry[]]>([
    ['só os meus', [full[0], full[1], grant('patients.view', 'own')]],
    ['sem patients.view', [full[0], full[1]]],
    ['sem patients.create', [full[0], full[2]]],
    ['sem system.import', [full[1], full[2]]],
  ])('%s: não importa e o item some do menu', (_, entries) => {
    expect(canImport(new Map(entries))).toBe(false)
    expect(items(new Map(entries))).not.toContain('import')
  })

  it('as outras chaves do menu seguem como estão', () => {
    expect(menuCan(new Map([grant('agenda.view', 'own')]))('agenda.view')).toBe(true)
  })
})
