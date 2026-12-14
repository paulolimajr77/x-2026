// 2.4r1: isolamento do Realtime contra o Supabase LOCAL (sem navegador). Quem assina é o papel
// `authenticated` com o token da pessoa: a RLS é a única barreira. Cada recusa tem um controle
// positivo no mesmo evento, senão "não recebeu nada" passaria com o Realtime parado.
import { existsSync } from 'node:fs'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'
import { DEV_PASSWORD } from './helpers/platform-admin'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')

test.describe.configure({ mode: 'serial' })

const clinic = (letter: 'a' | 'b'): TempMember => ({
  userId: `e24a0000-0000-4000-8000-00000000000${letter === 'a' ? '1' : '2'}`,
  orgId: `e24a0000-0000-4000-8000-00000000000${letter}`,
  slug: `e2e-realtime-${letter}`,
  orgName: `Realtime ${letter.toUpperCase()}`,
  email: `admin.${letter}@teste24r.local`,
  password: DEV_PASSWORD,
  role: 'admin',
})
const A = clinic('a')
const B = clinic('b')
const person = (n: string, role: string) => ({
  userId: `e24a0000-0000-4000-8000-0000000000${n}`,
  orgId: A.orgId,
  email: `${role.toLowerCase().replaceAll(' ', '.')}@teste24r.local`,
  password: DEV_PASSWORD,
  role,
})
const NO_PERMISSION = person('11', 'RT Sem')
const LOSES = person('12', 'RT Conversas')

const id = (kind: string, c: TempMember) => `e24a000${kind}-0000-4000-8000-${c.orgId.slice(-12)}`
const conversation = (c: TempMember) => id('3', c)

async function seed(c: TempMember) {
  await createTempMember(c)
  await db('update public.organizations set max_users = 10 where id = $1', [c.orgId])
  await db(
    `insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
     values ($1, $2, 'whatsapp_waha', 'Realtime', 'connected', repeat($3, 64))`,
    [id('1', c), c.orgId, c.orgId.slice(-1)],
  )
  await db(
    `insert into public.contacts (id, organization_id, address_kind, address)
     values ($1, $2, 'phone', '+351910000000')`,
    [id('2', c), c.orgId],
  )
  await db(
    `insert into public.conversations (id, organization_id, channel_id, contact_id)
     values ($1, $2, $3, $4)`,
    [conversation(c), c.orgId, id('1', c), id('2', c)],
  )
}

test.beforeAll(async () => {
  await removeTempMember(A)
  await removeTempMember(B)
  await seed(A)
  await seed(B)
  for (const [role, permission] of [
    [NO_PERMISSION.role, null],
    [LOSES.role, 'ai_channels.conversations_view'],
  ] as const) {
    const [created] = await db<{ id: string }>(
      'insert into public.roles (organization_id, name) values ($1, $2) returning id',
      [A.orgId, role],
    )
    if (permission)
      await db(
        'insert into public.role_permissions (role_id, organization_id, permission_key) values ($1, $2, $3)',
        [created!.id, A.orgId, permission],
      )
  }
  await addTempPerson(NO_PERMISSION)
  await addTempPerson(LOSES)
})

const clients: SupabaseClient[] = []
test.afterEach(async () => {
  for (const client of clients.splice(0)) await client.removeAllChannels()
})
test.afterAll(async () => {
  for (const c of [A, B]) {
    await db('delete from public.messages where organization_id = $1', [c.orgId])
    await db('delete from public.conversations where organization_id = $1', [c.orgId])
    await removeTempMember(c)
  }
  for (const p of [NO_PERMISSION, LOSES])
    await db('delete from auth.users where id = $1', [p.userId])
})

type Row = { id: string; organization_id: string }

/** Assina como `who` (null = anônimo) e só volta quando o banco confirmou a assinatura. */
async function listen(
  who: { email: string; password: string } | null,
  table: 'conversations' | 'messages',
  filter: string,
): Promise<Row[]> {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
  clients.push(client)
  if (who) {
    const { data, error } = await client.auth.signInWithPassword({
      email: who.email,
      password: who.password,
    })
    expect(error).toBeNull()
    await client.realtime.setAuth(data.session!.access_token)
  }
  const rows: Row[] = []
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`sem assinatura: ${table} ${filter}`)), 30_000)
    client
      .channel(`t-${clients.length}-${table}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter }, (change) => {
        rows.push(change.new as Row)
      })
      .on('system', {}, (message: { extension?: string; status?: string }) => {
        if (message.extension !== 'postgres_changes' || message.status !== 'ok') return
        clearTimeout(timer)
        resolve()
      })
      .subscribe()
  })
  return rows
}

const touch = (c: TempMember) =>
  db('update public.conversations set unread_count = unread_count + 1 where id = $1', [
    conversation(c),
  ])
const inbound = (c: TempMember) =>
  db(
    `insert into public.messages (organization_id, conversation_id, direction, author_kind, status)
     values ($1, $2, 'in', 'contact', 'received')`,
    [c.orgId, conversation(c)],
  )
/** Folga depois do controle positivo: um evento indevido já teria chegado junto. */
const settle = () => new Promise((r) => setTimeout(r, 3_000))
const orgs = (rows: Row[]) => [...new Set(rows.map((r) => r.organization_id))]

test('conversas: outra clínica, sem permissão e anônimo não recebem nada', async () => {
  test.setTimeout(120_000)
  const ownA = await listen(A, 'conversations', `organization_id=eq.${A.orgId}`)
  const ownB = await listen(B, 'conversations', `organization_id=eq.${B.orgId}`)
  const intruder = await listen(A, 'conversations', `organization_id=eq.${B.orgId}`)
  const noPermission = await listen(NO_PERMISSION, 'conversations', `organization_id=eq.${A.orgId}`)
  const anonymous = await listen(null, 'conversations', `organization_id=eq.${A.orgId}`)

  await touch(A)
  await touch(B)

  await expect.poll(() => orgs(ownA), { timeout: 30_000 }).toEqual([A.orgId])
  await expect.poll(() => orgs(ownB), { timeout: 30_000 }).toEqual([B.orgId])
  await settle()
  expect(intruder).toEqual([])
  expect(noPermission).toEqual([])
  expect(anonymous).toEqual([])
})

test('mensagens: a clínica A não recebe a mensagem da conversa de B', async () => {
  test.setTimeout(120_000)
  const ownB = await listen(B, 'messages', `conversation_id=eq.${conversation(B)}`)
  const intruder = await listen(A, 'messages', `conversation_id=eq.${conversation(B)}`)
  const noPermission = await listen(
    NO_PERMISSION,
    'messages',
    `conversation_id=eq.${conversation(B)}`,
  )

  await inbound(B)

  await expect.poll(() => orgs(ownB), { timeout: 30_000 }).toEqual([B.orgId])
  await settle()
  expect(intruder).toEqual([])
  expect(noPermission).toEqual([])
})

test('perder a permissão corta os eventos seguintes da assinatura aberta', async () => {
  test.setTimeout(120_000)
  const control = await listen(A, 'conversations', `organization_id=eq.${A.orgId}`)
  const loses = await listen(LOSES, 'conversations', `organization_id=eq.${A.orgId}`)

  await touch(A)
  await expect.poll(() => loses.length, { timeout: 30_000 }).toBe(1)

  await db(
    `delete from public.role_permissions where organization_id = $1
       and role_id = (select id from public.roles where organization_id = $1 and name = $2)`,
    [A.orgId, LOSES.role],
  )
  const before = control.length
  await touch(A)
  await expect.poll(() => control.length, { timeout: 30_000 }).toBe(before + 1)
  await settle()
  expect(loses).toHaveLength(1)
})
