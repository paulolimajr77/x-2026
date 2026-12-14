// Duas chamadas ao mesmo tempo na cota de IA (2.7), contra o Supabase LOCAL, sem navegador: a
// segunda reserva espera a primeira e vê o que ela reservou. Clínica própria.
import { expect, test } from '@playwright/test'
import { Client } from 'pg'
import { DB_URL, db } from './helpers/db'

const ORG = 'e2700000-0000-4000-8000-00000000000c'
const RESERVE = 'select * from public.ai_reserve($1, 6000)'
const clean = () => db('delete from public.organizations where id = $1', [ORG])

test.beforeAll(async () => {
  await clean()
  // Cota de 1 centavo = 10.000 micros: cabe uma reserva de 6.000, não duas.
  await db(
    `insert into public.organizations
       (id, name, slug, country, currency, locale, timezone, ai_monthly_allowance_cents)
     values ($1, 'IA Cota Concorrência', 'e2e-ia-cota-concorrencia', 'PT', 'EUR', 'pt-PT',
       'Europe/Lisbon', 1)`,
    [ORG],
  )
})

test.afterAll(clean)

/** Conexão com transação aberta, como o servidor do app (service_role). */
async function openAsService(): Promise<Client> {
  const client = new Client({ connectionString: DB_URL })
  await client.connect()
  await client.query('begin')
  await client.query('set local role service_role')
  await client.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`)
  // Se a trava nunca soltar, o teste falha em vez de ficar pendurado.
  await client.query(`set local statement_timeout = '10s'`)
  return client
}

test('duas reservas juntas: a segunda espera e é recusada', async () => {
  const a = await openAsService()
  const b = await openAsService()
  try {
    expect((await a.query(RESERVE, [ORG])).rows[0].outcome).toBe('ok')
    const second = b.query(RESERVE, [ORG]).then(
      (result) => result.rows[0].outcome as string,
      (error: Error) => error.message,
    )
    const early = await Promise.race([
      second,
      new Promise<string>((resolve) => setTimeout(() => resolve('esperando'), 500)),
    ])
    expect(early).toBe('esperando')
    await a.query('commit')
    expect(await second).toBe('budget_exhausted')
    await b.query('commit')
  } finally {
    await a.end()
    await b.end()
  }
  const [open] = await db<{ n: number }>(
    'select count(*)::int as n from app.ai_reservations where organization_id = $1',
    [ORG],
  )
  expect(open.n).toBe(1)
})
