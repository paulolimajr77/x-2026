// 1.41-10: a preferência "painel de profissionais neste aparelho" vive num módulo só, usado pela
// agenda (filtro de profissionais) e por Meu perfil. Vale o comportamento da agenda: ao assinar, o
// módulo relê o aparelho; assim uma mudança feita do outro lado aparece sem recarregar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PANEL_STORAGE_KEY } from '@/lib/account/schema'
import { readPanel, subscribe, writePanel } from '@/lib/account/panel-preference'

function stubStorage(options: { broken?: boolean } = {}) {
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => {
      if (options.broken) throw new Error('bloqueado')
      return store.get(key) ?? null
    },
    setItem: (key: string, value: string) => {
      if (options.broken) throw new Error('bloqueado')
      store.set(key, value)
    },
  }
  vi.stubGlobal('window', { localStorage })
  return store
}

let store: Map<string, string>
beforeEach(() => {
  store = stubStorage()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('preferência do painel de profissionais (neste aparelho)', () => {
  it('sem nada guardado, ou com valor estranho, o modo é automático', () => {
    expect(readPanel()).toBe('auto')
    store.set(PANEL_STORAGE_KEY, 'qualquer-coisa')
    const unsubscribe = subscribe(() => {})
    expect(readPanel()).toBe('auto')
    unsubscribe()
  })

  it('gravar guarda no aparelho e avisa quem está assinando', () => {
    const heard = vi.fn()
    const unsubscribe = subscribe(heard)
    writePanel('collapsed')
    expect(store.get(PANEL_STORAGE_KEY)).toBe('collapsed')
    expect(heard).toHaveBeenCalledTimes(1)
    expect(readPanel()).toBe('collapsed')
    unsubscribe()
    writePanel('open')
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('mudar no filtro da agenda e abrir Meu perfil mostra o valor novo, sem recarregar', () => {
    // Meu perfil já tinha gravado "open" nesta página...
    const closeProfile = subscribe(() => {})
    writePanel('open')
    closeProfile()
    // ...a agenda muda para "collapsed" (outro ponto grava no mesmo aparelho)...
    store.set(PANEL_STORAGE_KEY, 'collapsed')
    // ...e ao abrir Meu perfil de novo, ao assinar relê o aparelho.
    const reopenProfile = subscribe(() => {})
    expect(readPanel()).toBe('collapsed')
    reopenProfile()
  })

  it('sem armazenamento (janela privativa) não quebra: grava na memória e avisa', () => {
    vi.unstubAllGlobals()
    stubStorage({ broken: true })
    const heard = vi.fn()
    const unsubscribe = subscribe(heard)
    expect(readPanel()).toBe('auto')
    expect(() => writePanel('open')).not.toThrow()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(readPanel()).toBe('open')
    unsubscribe()
  })
})
