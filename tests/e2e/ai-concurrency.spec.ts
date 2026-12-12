// Duas conexões ao mesmo tempo (2.6) contra o Supabase LOCAL, sem navegador: desligar a chave
// própria e apontar um ponto para ela nunca passam os dois. Clínica e pessoa próprias.
import { expect, test } from '@playwright/test'
import { Client } from 'pg'
import { DB_URL, db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

// Os dois testes mexem na mesma clínica: um de cada vez.
test.describe.configure({ mode: 'serial' })

const ADMIN: TempMember = {
  userId: 'e2600000-0000-4000-8000-000000000001',
  orgId: 'e2600000-0000-4000-8000-00000000000a',
  slug: 'e2e-ia-concorrencia',
  orgName: 'IA Concorrência',
  email: 'ia.concorrencia@teste260.local',
  password: 'senha-dev-local-123',
  role: 'admin',
}

const DISABLE = `select public.set_ai_credential_enabled($1, 'openai', false)`
const POINT = `select public.set_ai_point_model($1, 'attendance', 'openai', 'modelo-teste')`

test.beforeEach(async () => {
  await createTempMember(ADMIN)
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [ADMIN.orgId],
  )
  await db(
    `with c as (
       insert into public.ai_credentials (organization_id, provider, key_last4, terms_ack_at)
       values ($1, 'openai', 'aaaa', now()) returning id)
     insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
     select c.id, $1, 'v1.aaa.bbb.ccc' from c`,
    [ADMIN.orgId],
  )
})

test.afterAll(async () => {
  await removeTempMember(ADMIN)
})

/** Conexão com transação aberta, como o administrador da clínica. */
async function openAsAdmin(): Promise<Client> {
  const client = new Client({ connectionString: DB_URL })
  await client.connect()
  await client.query('begin')
  await client.query('set local role authenticated')
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: ADMIN.userId, role: 'authenticated' }),
  ])
  // Se a trava nunca soltar, o teste falha em vez de ficar pendurado.
  await client.query(`set local statement_timeout = '10s'`)
  return client
}

/** A faz `first` sem confirmar; B tem de esperar e, depois do commit de A, falhar. */
async function race(first: string, second: string): Promise<string> {
  const a = await openAsAdmin()
  const b = await openAsAdmin()
  try {
    await a.query(first, [ADMIN.orgId])
    const outcome = b.query(second, [ADMIN.orgId]).then(
      () => 'ok',
      (error: Error) => error.message,
    )
    const early = await Promise.race([
      outcome,
      new Promise<string>((resolve) => setTimeout(() => resolve('esperando'), 500)),
    ])
    expect(early).toBe('esperando')
    await a.query('commit')
    return await outcome
  } finally {
    await a.end()
    await b.end()
  }
}

test('quem desliga primeiro vence: o apontamento espera e é recusado', async () => {
  expect(await race(DISABLE, POINT)).toBe('credential_disabled')
  const points = await db('select 1 from public.ai_point_models where organization_id = $1', [
    ADMIN.orgId,
  ])
  expect(points).toHaveLength(0)
})

test('quem aponta primeiro vence: o desligamento espera e é recusado', async () => {
  expect(await race(POINT, DISABLE)).toBe('credential_in_use')
  const rows = await db('select enabled from public.ai_credentials where organization_id = $1', [
    ADMIN.orgId,
  ])
  expect(rows).toEqual([{ enabled: true }])
})
