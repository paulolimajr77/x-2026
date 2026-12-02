import { describe, expect, it } from 'vitest'
import { handleRecoveryRequest } from '@/lib/auth/recover-core'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('handleRecoveryRequest', () => {
  it('responde sem esperar o trabalho lento (provedor lento)', async () => {
    const tasks: Array<() => Promise<void>> = []
    let finished = false
    const t0 = Date.now()
    const state = handleRecoveryRequest(
      'existe@teste.local',
      (t) => tasks.push(t),
      async () => {
        await sleep(300)
        finished = true
      },
    )
    expect(Date.now() - t0).toBeLessThan(100)
    expect(state).toEqual({ status: 'sent' })
    expect(finished).toBe(false)
    await tasks[0]()
    expect(finished).toBe(true)
  })

  it('resultado idêntico para e-mail existente e inexistente (e o trabalho que falha não vaza)', async () => {
    const run = (work: (e: string) => Promise<void>) => {
      const tasks: Array<() => Promise<void>> = []
      const state = handleRecoveryRequest('a@teste.local', (t) => tasks.push(t), work)
      return { state, tasks }
    }
    const existing = run(async () => {})
    const missing = run(async () => {
      throw new Error('user_not_found')
    })
    expect(existing.state).toEqual(missing.state)
    await expect(missing.tasks[0]()).resolves.toBeUndefined()
  })

  it('formato inválido: invalid e nada agendado', () => {
    let scheduled = 0
    for (const raw of ['', 'sem-arroba', null, 'a@b.pt\nx']) {
      expect(
        handleRecoveryRequest(
          raw,
          () => scheduled++,
          async () => {},
        ),
      ).toEqual({
        status: 'invalid',
      })
    }
    expect(scheduled).toBe(0)
  })
})
