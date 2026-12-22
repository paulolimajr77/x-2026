// @vitest-environment jsdom
// 2.4n PR B: as preferências deste aparelho (por tipo de aviso: na tela, no navegador, som), guardadas
// por pessoa e por clínica. Tudo que vier estranho do armazenamento cai no padrão (tudo ligado).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_PREFS,
  kindPrefs,
  prefsKey,
  readPrefs,
  writePrefs,
} from '@/lib/notifications/prefs'

const ME = 'user-1'
const A = 'org-a'
const B = 'org-b'

beforeEach(() => window.localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('preferências deste aparelho', () => {
  it('sem nada guardado: tudo ligado nos três avisos', () => {
    expect(readPrefs(ME, A)).toEqual(DEFAULT_PREFS)
    expect(Object.keys(DEFAULT_PREFS)).toEqual([
      'message_inbound',
      'conversation_assigned',
      'handoff',
    ])
    for (const kind of Object.values(DEFAULT_PREFS))
      expect(kind).toEqual({ screen: true, browser: true, sound: true })
  })

  it('guarda por pessoa E por clínica: outra clínica ou outra pessoa não herdam', () => {
    const changed = structuredClone(DEFAULT_PREFS)
    changed.handoff.sound = false
    expect(writePrefs(ME, A, changed)).toBe(true)
    expect(readPrefs(ME, A).handoff.sound).toBe(false)
    expect(readPrefs(ME, B).handoff.sound).toBe(true)
    expect(readPrefs('user-2', A).handoff.sound).toBe(true)
    expect(prefsKey(ME, A)).not.toBe(prefsKey(ME, B))
  })

  it('JSON quebrado, tipo errado e campo desconhecido não derrubam: valem os padrões', () => {
    window.localStorage.setItem(prefsKey(ME, A), '{nao é json')
    expect(readPrefs(ME, A)).toEqual(DEFAULT_PREFS)
    window.localStorage.setItem(
      prefsKey(ME, A),
      JSON.stringify({
        handoff: { screen: 'não', sound: false, extra: 1 },
        outro: { screen: false },
      }),
    )
    const read = readPrefs(ME, A)
    expect(read.handoff).toEqual({ screen: true, browser: true, sound: false })
    expect(read).not.toHaveProperty('outro')
  })

  it('armazenamento bloqueado: lê o padrão e a gravação diz que não deu', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqueado')
    })
    expect(readPrefs(ME, A)).toEqual(DEFAULT_PREFS)
    expect(writePrefs(ME, A, DEFAULT_PREFS)).toBe(false)
    spy.mockRestore()
  })

  it('sem saber quem é a pessoa (rota fora do ar), vale o padrão do tipo', () => {
    expect(kindPrefs(null, A, 'handoff')).toEqual({ screen: true, browser: true, sound: true })
    writePrefs(ME, A, {
      ...DEFAULT_PREFS,
      handoff: { screen: false, browser: false, sound: false },
    })
    expect(kindPrefs(ME, A, 'handoff')).toEqual({ screen: false, browser: false, sound: false })
    expect(kindPrefs(ME, A, 'message_inbound').screen).toBe(true)
  })
})
