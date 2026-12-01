import { describe, expect, it } from 'vitest'
import type { ModuleKey } from '@/lib/modules/catalog'
import { NAV, neededPermissions, visibleNav } from '@/lib/nav'
import { PERMISSIONS, type PermissionKey } from '@/lib/permissions/catalog'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const allPerms = () => true
const allModules = () => true
const keys = (items: { key: string }[]) => items.map((i) => i.key)

describe('menu lateral', () => {
  it('com tudo liberado, aparecem 13 itens', () => {
    expect(visibleNav(NAV, allPerms, allModules)).toHaveLength(13)
  })

  it('sem finance.view, Financeiro some', () => {
    const can = (k: PermissionKey) => k !== 'finance.view'
    const shown = keys(visibleNav(NAV, can, allModules))
    expect(shown).not.toContain('finance')
    expect(shown).toContain('agenda')
  })

  it('sem o módulo ai_agent, o grupo IA some inteiro', () => {
    const has = (m: ModuleKey) => m !== 'ai_agent'
    const shown = visibleNav(NAV, allPerms, has)
    expect(shown.filter((i) => i.group === 'ai')).toHaveLength(0)
    expect(shown).toHaveLength(9)
  })

  it('item com várias permissões aparece se QUALQUER uma vale', () => {
    const only = (k: PermissionKey) => k === 'reports.leads'
    expect(keys(visibleNav(NAV, only, allModules))).toEqual(['home', 'reports'])
    const none = () => false
    expect(keys(visibleNav(NAV, none, allModules))).toEqual(['home'])
  })

  it('chaves únicas, rotas únicas, permissões existem no catálogo e texto nos dois idiomas', () => {
    expect(new Set(NAV.map((i) => i.key)).size).toBe(NAV.length)
    expect(new Set(NAV.map((i) => i.href)).size).toBe(NAV.length)
    for (const k of neededPermissions(NAV)) expect(PERMISSIONS[k], k).toBeDefined()
    for (const item of NAV) {
      const name = item.labelKey.replace(/^nav\./, '')
      expect((ptBR.nav as Record<string, string>)[name], item.key).toBeTruthy()
      expect((ptPT.nav as Record<string, string>)[name], item.key).toBeTruthy()
    }
  })

  it('neededPermissions lista cada chave uma vez', () => {
    const list = neededPermissions(NAV)
    expect(new Set(list).size).toBe(list.length)
  })
})
