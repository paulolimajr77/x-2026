// Fila (2.8): duas conexões de verdade pedindo jobs ao mesmo tempo, no Supabase LOCAL. Sem navegador.
// O worker do webServer também consome a fila: por isso o tipo é um que nenhum handler registra.
import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { Client } from 'pg'
import { db, DB_URL } from './helpers/db'

test.describe.configure({ mode: 'serial' })

const ORG = randomUUID()
// Tipo válido na tabela mas SEM handler no worker (se um dia ganhar, trocar por outro da lista).
const KIND = 'memory_compact'
const CLAIM = 'select id from public.claim_jobs($1, array[$2]::text[], 10)'

test.beforeAll(async () => {
  await db(
    `insert into public.organizations (id, name, slug, country, currency, locale, timezone)
     values ($1, 'Fila Concorrência', $2, 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon')`,
    [ORG, `e2e-fila-${ORG.slice(0, 8)}`],
  )
})

test.afterAll(async () => {
  await db('delete from public.organizations where id = $1', [ORG])
})

async function connect(): Promise<Client> {
  const client = new Client({ connectionString: DB_URL })
  await client.connect()
  await client.query('set role service_role')
  return client
}

/** Duas na raia A, uma na raia B. Devolve os ids na ordem. */
async function seed(): Promise<string[]> {
  await db('delete from app.jobs where organization_id = $1', [ORG])
  const ids: string[] = []
  for (const lane of ['a', 'a', 'b']) {
    const [row] = await db<{ id: string }>(
      `select app.enqueue_job($1, $2, $3, '{}'::jsonb) as id`,
      [ORG, KIND, lane],
    )
    ids.push(row!.id)
  }
  return ids
}

const running = () =>
  db<{ lane_key: string; n: number }>(
    `select lane_key, count(*)::int as n from app.jobs
      where organization_id = $1 and status = 'running' group by lane_key order by lane_key`,
    [ORG],
  )

test('com a primeira transação ainda aberta, a segunda não pega a mesma raia', async () => {
  const [first, , other] = await seed()
  const [one, two] = [await connect(), await connect()]
  try {
    await one.query('begin')
    const got = (await one.query<{ id: string }>(CLAIM, ['w1', KIND])).rows.map((r) => r.id)
    expect(got.sort()).toEqual([first, other].sort())
    // Pode esperar pela primeira ou pular: nunca errar nem levar o que já saiu.
    const second = two.query<{ id: string }>(CLAIM, ['w2', KIND])
    second.catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 500))
    await one.query('commit')
    expect((await second).rows).toEqual([])
    expect(await running()).toEqual([
      { lane_key: 'a', n: 1 },
      { lane_key: 'b', n: 1 },
    ])
  } finally {
    await Promise.all([one.end(), two.end()])
  }
})

test('pedidos simultâneos repetidos: cada job roda uma vez, um por raia', async () => {
  const clients = [await connect(), await connect()]
  try {
    for (let round = 0; round < 10; round++) {
      const ids = await seed()
      const claimAll = async () =>
        (
          await Promise.all(clients.map((c, i) => c.query<{ id: string }>(CLAIM, [`w${i}`, KIND])))
        ).flatMap((res) => res.rows.map((r) => r.id))

      const firstWave = await claimAll()
      expect(firstWave.sort()).toEqual([ids[0], ids[2]].sort())
      expect((await running()).every((lane) => lane.n === 1)).toBe(true)

      for (const id of firstWave) await clients[0]!.query('select public.complete_job($1)', [id])
      expect(await claimAll()).toEqual([ids[1]])
    }
  } finally {
    await Promise.all(clients.map((c) => c.end()))
  }
})
