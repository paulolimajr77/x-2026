// Os dois sinais de restrição do número (porte de tests/unit/waha-restriction.test.ts do Deskcomm)
// e o que o cliente WAHA pede para o vigia: lista de sessões e proxy.
import { describe, expect, it, vi } from 'vitest'
import { lerRestricaoDoNumero } from '@/lib/channels/restricao-do-numero'
import { createWahaClient } from '@/lib/channels/waha-client'

const off = { reachoutTimelock: { isActive: false }, messageCapping: { cappingStatus: 'NONE' } }

describe('lerRestricaoDoNumero', () => {
  it.each([
    ['timelock ativo: 463', { reachoutTimelock: { isActive: true } }, '463', false],
    ['cota esgotada: 475', { messageCapping: { cappingStatus: 'CAPPED' } }, '475', false],
    [
      'timelock vem antes da cota',
      { reachoutTimelock: { isActive: true }, messageCapping: { cappingStatus: 'CAPPED' } },
      '463',
      false,
    ],
    ['medido e limpo', off, null, false],
    ['sem os campos: não mediu', { id: '351@c.us' }, null, true],
    ['lixo: não mediu', 'x', null, true],
  ])('%s', (_, me, codigo, semMedida) => {
    expect(lerRestricaoDoNumero(me)).toEqual({ codigo, semMedida })
  })
})

describe('cliente WAHA para o vigia', () => {
  const client = (fetchImpl: typeof fetch) =>
    createWahaClient({ baseUrl: 'http://waha:3000', apiKey: 'k' }, fetchImpl)
  const body = (fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>) =>
    JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)) as { config: Record<string, unknown> }

  it('lista as sessões com status, me e config', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json([{ name: 's1', status: 'WORKING', me: { id: '1@c.us' } }]),
    )
    await expect(client(fetchImpl).listSessions()).resolves.toEqual([
      { name: 's1', status: 'WORKING', me: { id: '1@c.us' }, config: {} },
    ])
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('/api/sessions?all=true')
  })

  it('resposta que não é lista: erro, não "nenhuma sessão"', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ error: 'x' }))
    await expect(client(fetchImpl).listSessions()).rejects.toMatchObject({
      code: 'waha_bad_response',
    })
  })

  it.each([
    [{ server: 'p:8080' }, { server: 'p:8080' }],
    [null, undefined],
  ])('a sessão nasce com o proxy %o', async (proxy, expected) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({}))
    await client(fetchImpl).startSession('s1', 'http://app/hook', 'segredo', proxy)
    expect(body(fetchImpl).config.proxy).toEqual(expected)
  })
})
