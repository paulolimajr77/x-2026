import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ModuleKey } from '@/lib/modules/catalog'
import { NAV_ICONS } from '@/components/layout/nav-icons'
import { NAV, NAV_GROUPS, neededModules, neededPermissions, visibleNav } from '@/lib/nav'
import { PERMISSIONS, type PermissionKey } from '@/lib/permissions/catalog'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const allPerms = () => true
const allModules = () => true
const keys = (items: { key: string }[]) => items.map((i) => i.key)

describe('menu lateral', () => {
  it('com tudo liberado, aparecem só os 7 itens que têm página', () => {
    expect(visibleNav(NAV, allPerms, allModules)).toHaveLength(7)
  })

  it('os grupos seguem a ordem do desenho, cada um com os seus itens', () => {
    expect(NAV_GROUPS).toEqual(['main', 'care', 'business', 'ai', 'settings'])
    const of = (group: string) => keys(NAV.filter((i) => i.group === group))
    expect(of('main')).toEqual(['home', 'agenda', 'conversations'])
    expect(of('care')).toEqual(['patients', 'leads'])
    expect(of('business')).toEqual(['sales', 'finance', 'reports'])
    expect(of('ai')).toEqual(['agents', 'flows', 'knowledge', 'channels'])
    expect(of('settings')).toEqual(['settings'])
    // A lista já vem na ordem dos grupos: ninguém precisa reordenar na tela.
    expect(NAV_GROUPS.flatMap(of)).toEqual(keys(NAV))
  })

  it('todo item tem ícone e os títulos dos grupos existem nos dois idiomas', () => {
    for (const item of NAV) expect(NAV_ICONS[item.key], item.key).toBeDefined()
    for (const messages of [ptBR, ptPT]) {
      const shell = messages.shell as Record<string, string>
      expect(shell.groupCare).toBe('Atendimento')
      expect(shell.groupBusiness).toBe('Negócio')
      expect(shell.groupAi).toBe('Inteligência')
      expect(shell.groupSettings).toBe('Clínica')
    }
  })

  it('os nomes do menu são os do desenho, nos dois idiomas', () => {
    for (const messages of [ptBR, ptPT]) {
      expect(messages.nav.agents).toBe('Agentes de IA')
      expect(messages.nav.flows).toBe('Follow-up')
      expect(messages.nav.knowledge).toBe('Conhecimento')
      expect(messages.settingsNav.hours).toBe('Horários e feriados')
    }
  })

  it('sem finance.view, Financeiro some', () => {
    const can = (k: PermissionKey) => k !== 'finance.view'
    const shown = keys(visibleNav(NAV, can, allModules))
    expect(shown).not.toContain('finance')
    expect(shown).toContain('agenda')
  })

  const CHANNEL_MODULES = ['ai_agent', 'auto_messages', 'social_channels', 'web_chat'] as const

  it('sem o módulo ai_agent, do grupo IA sobra só Canais', () => {
    const has = (m: ModuleKey) => m !== 'ai_agent'
    const shown = visibleNav(NAV, allPerms, has)
    expect(keys(shown.filter((i) => i.group === 'ai'))).toEqual(['channels'])
    expect(shown).toHaveLength(7)
  })

  it.each(CHANNEL_MODULES)('Canais aparece só com o módulo %s', (module) => {
    expect(keys(visibleNav(NAV, allPerms, (m) => m === module))).toContain('channels')
  })

  it('sem nenhum módulo de canal, o grupo IA some inteiro', () => {
    const has = (m: ModuleKey) => !(CHANNEL_MODULES as readonly ModuleKey[]).includes(m)
    const shown = visibleNav(NAV, allPerms, has)
    expect(shown.filter((i) => i.group === 'ai')).toHaveLength(0)
    expect(shown).toHaveLength(6)
  })

  it.each([
    'ai_channels.channels_connect',
    'ai_channels.channels_disconnect',
    'automations.whatsapp_view',
  ] as const)('Canais aparece com %s', (permission) => {
    expect(keys(visibleNav(NAV, (k) => k === permission, allModules))).toEqual(['home', 'channels'])
  })

  it('o menu consulta os módulos de Canais', () => {
    expect(neededModules(NAV)).toEqual(expect.arrayContaining([...CHANNEL_MODULES]))
  })

  it('item com várias permissões aparece se QUALQUER uma vale', () => {
    const only = (k: PermissionKey) => k === 'system.import'
    expect(keys(visibleNav(NAV, only, allModules))).toEqual(['home', 'settings'])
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

  it('todo item do menu que aparece tem página', () => {
    for (const item of visibleNav(NAV, allPerms, allModules)) {
      const dir = item.href === '/' ? '' : item.href
      expect(existsSync(join(process.cwd(), 'app', '(app)', dir, 'page.tsx')), item.href).toBe(true)
    }
  })

  it('item ainda sem página não aparece', () => {
    const shown = keys(visibleNav(NAV, allPerms, allModules))
    for (const key of ['conversations', 'leads', 'reports', 'agents', 'flows', 'knowledge']) {
      expect(shown, key).not.toContain(key)
    }
  })

  it('neededPermissions lista cada chave uma vez', () => {
    const list = neededPermissions(NAV)
    expect(new Set(list).size).toBe(list.length)
  })
})
