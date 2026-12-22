// @vitest-environment jsdom
// O som mudo em produção (22/12): o contexto de áudio nascia suspenso e nada o destravava antes do
// aviso. A casca destrava no primeiro gesto; o estado aparece em Notificações.
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeAudio {
  static made = 0
  state: 'suspended' | 'running' = 'suspended'
  onstatechange: (() => void) | null = null
  constructor() {
    FakeAudio.made += 1
  }
  resume() {
    this.state = 'running'
    this.onstatechange?.()
    return Promise.resolve()
  }
}

async function load() {
  vi.resetModules()
  const sounds = await import('@/lib/notifications/sounds')
  const { useAudioUnlock } = await import('@/hooks/notifications/useAudioUnlock')
  return { sounds, useAudioUnlock }
}

beforeEach(() => {
  FakeAudio.made = 0
  vi.stubGlobal('AudioContext', FakeAudio)
})
afterEach(() => vi.unstubAllGlobals())

describe('destravar o som', () => {
  it('antes de qualquer gesto o som está bloqueado e nenhum contexto foi criado', async () => {
    const { sounds } = await load()
    expect(sounds.audioState()).toBe('suspended')
    expect(FakeAudio.made).toBe(0)
  })

  it('o primeiro clique na página libera o som e avisa quem assina o estado', async () => {
    const { sounds, useAudioUnlock } = await load()
    const seen = vi.fn()
    sounds.subscribeAudio(seen)
    const Probe = () => {
      useAudioUnlock()
      return null
    }
    render(<Probe />)
    window.dispatchEvent(new Event('pointerdown'))
    await vi.waitFor(() => expect(sounds.audioState()).toBe('running'))
    expect(seen).toHaveBeenCalled()
    // Liberado: outro gesto não faz nada; se o áudio voltar a suspender, o gesto seguinte libera de novo.
    window.dispatchEvent(new Event('keydown'))
    expect(FakeAudio.made).toBe(1)
    const ctx = sounds as unknown as { audioState: () => string }
    expect(ctx.audioState()).toBe('running')
  })

  it('o teclado também libera', async () => {
    const { sounds, useAudioUnlock } = await load()
    const Probe = () => {
      useAudioUnlock()
      return null
    }
    render(<Probe />)
    window.dispatchEvent(new Event('keydown'))
    await vi.waitFor(() => expect(sounds.audioState()).toBe('running'))
  })

  it('navegador sem Web Audio: estado "unsupported", sem erro', async () => {
    vi.stubGlobal('AudioContext', undefined)
    vi.stubGlobal('webkitAudioContext', undefined)
    const { sounds } = await load()
    expect(sounds.audioState()).toBe('unsupported')
    await expect(sounds.unlockAudio()).resolves.toBeUndefined()
  })
})
