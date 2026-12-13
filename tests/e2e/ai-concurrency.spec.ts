// Duas conexões ao mesmo tempo (2.6c) contra o Supabase LOCAL, sem navegador: desligar a chave
// própria e apontar um uso (ou o modelo padrão) para ela nunca passam os dois. Clínica própria.
import { expect, test } from '@playwright/test'
import { Client } from 'pg'
import { seedAiKey } from './helpers/ai-key'
import { DB_URL, db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

// Os testes mexem na mesma clínica: um de cada vez.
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

const DISABLE = `select public.set_ai_credential_enabled($1, $2, false)`
const TARGETS = [
  {
    name: 'um uso',
    sql: `select public.set_ai_point_model($1, 'agent_turn', $2, 'modelo-teste')`,
    table: 'public.ai_point_models',
  },
  {
    name: 'o modelo padrão',
    sql: `select public.set_ai_default_model($1, $2, 'modelo-teste')`,
    table: 'public.ai_org_model_default',
  },
]

let keyId = ''

test.beforeEach(async () => {
  await createTempMember(ADMIN)
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [ADMIN.orgId],
  )
  keyId = await seedAiKey(ADMIN.orgId, 'Principal')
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
    await a.query(first, [ADMIN.orgId, keyId])
    const outcome = b.query(second, [ADMIN.orgId, keyId]).then(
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

for (const { name, sql, table } of TARGETS) {
  test(`quem desliga primeiro vence: apontar ${name} espera e é recusado`, async () => {
    expect(await race(DISABLE, sql)).toBe('credential_disabled')
    expect(await db(`select 1 from ${table} where organization_id = $1`, [ADMIN.orgId])).toEqual([])
  })

  test(`quem aponta ${name} primeiro vence: o desligamento espera e é recusado`, async () => {
    expect(await race(sql, DISABLE)).toBe('credential_in_use')
    expect(
      await db('select enabled from public.ai_credentials where organization_id = $1', [
        ADMIN.orgId,
      ]),
    ).toEqual([{ enabled: true }])
  })
}
