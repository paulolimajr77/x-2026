// Caixa de entrada (2.4a) de ponta a ponta, no Supabase LOCAL, com o worker do webServer e um WAHA
// de mentira em 127.0.0.1. Roda no projeto "worker": grava um servidor em app.waha_servers.
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import pt from '../../messages/pt-PT.json' with { type: 'json' }
import { startWahaFake } from '../fixtures/waha-fake'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const t = pt.inbox
const RUN = randomUUID().slice(0, 8)
const clinic = (name: string): TempMember => ({
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-caixa-${name}-${RUN}`,
  orgName: `Caixa ${name} ${RUN}`,
  email: `caixa.${name}.${RUN}@teste24.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
})
const A = clinic('a')
const B = clinic('b')
const VIEWER = {
  userId: randomUUID(),
  orgId: A.orgId,
  email: `caixa.ver.${RUN}@teste24.local`,
  password: A.password,
  role: 'So ve conversas',
}
const SERVER_ID = randomUUID()
const CHANNEL_ID = randomUUID()
const SESSION = `e2e24_${RUN}`
const API_KEY = 'chave-ok-waha-caixa-24'
// A mesma chave FALSA do playwright.config.ts (32 bytes).
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!')
// O desconhecido é de outro país que o da clínica: o cadastro não pode reler o número como local.
const PHONE = { maria: '+351910055101', unknown: '+34612055102' }
const MARIA = randomUUID()
const PEDRO = randomUUID()

/** Mesmo formato de lib/crypto/aes-gcm.ts, que não pode ser importado fora do Next (server-only). */
function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

let waha: Awaited<ReturnType<typeof startWahaFake>>

test.beforeAll(async () => {
  await createTempMember(A)
  await createTempMember(B)
  // O administrador da A também é da B, para trocar de clínica em outra aba.
  await db('update public.organizations set max_users = 10 where id = any($1::uuid[])', [
    [A.orgId, B.orgId],
  ])
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1, $2, 'administrative', 'active', r.id from public.roles r
      where r.organization_id = $1 and r.is_protected`,
    [B.orgId, A.userId],
  )
  await db(
    `with r as (
       insert into public.roles (organization_id, name) values ($1, $2)
       returning id, organization_id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, r.organization_id, 'ai_channels.conversations_view' from r`,
    [A.orgId, VIEWER.role],
  )
  await addTempPerson(VIEWER)
  await db(
    `update public.business_hours set is_open = true, opens_at = '00:00', closes_at = '23:59'
      where organization_id = $1`,
    [A.orgId],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Santos', $3)`,
    [MARIA, A.orgId, PHONE.maria],
  )
  await db(
    `insert into public.patients
       (id, organization_id, full_name, responsible_patient_id, responsible_relationship)
     values ($1, $2, 'Pedro Santos', $3, 'parent')`,
    [PEDRO, A.orgId, MARIA],
  )
  waha = await startWahaFake(API_KEY)
  waha.addSession(SESSION)
  await db(
    `insert into app.waha_servers
       (id, name, base_url, api_key_ciphertext, max_sessions, enabled)
     values ($1, $2, $3, $4, 5, false)`,
    [SERVER_ID, `Servidor Caixa ${RUN}`, waha.url, encrypt(API_KEY, `waha:${SERVER_ID}`)],
  )
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Recepção', 'connected', $3, $4, $5)`,
    [
      CHANNEL_ID,
      A.orgId,
      SESSION,
      randomBytes(32).toString('hex'),
      { server_id: SERVER_ID, protection: { delayReadMs: 0, delayMinMs: 0, delayMaxMs: 0 } },
    ],
  )
})

test.afterAll(async () => {
  for (const table of ['messages', 'conversations', 'channels']) {
    await db(`delete from public.${table} where organization_id = $1`, [A.orgId])
  }
  await db('delete from app.waha_servers where id = $1', [SERVER_ID])
  await removeTempMember(A)
  await removeTempMember(B)
  await db('delete from auth.users where id = $1', [VIEWER.userId])
  await waha?.close()
})

async function receive(phone: string, text: string, name: string | null = null): Promise<string> {
  const [row] = await db<{ conversation_id: string }>(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', $2, $3, $4, $5, 'none', null, now(), false)`,
    [CHANNEL_ID, phone, name, randomUUID(), text],
  )
  return row!.conversation_id
}

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(A.orgName, { timeout: 60_000 })
}

const item = (page: Page, text: string) =>
  page.getByTestId('conversation-item').filter({ hasText: text })
const bubble = (page: Page, text: string) => page.getByTestId('message').filter({ hasText: text })
const box = (page: Page) => page.getByLabel(t.composer.label)

async function open(page: Page, conversation: string) {
  await page.goto(`/conversas/${conversation}`)
  await expect(page.getByTestId('conversation')).toBeVisible({ timeout: 60_000 })
}

async function reply(page: Page, text: string) {
  // Espera a tela ligar: digitar antes da hidratação perde o texto.
  await expect(async () => {
    await box(page).fill(text)
    await expect(page.getByRole('button', { name: t.composer.send })).toBeEnabled({
      timeout: 1000,
    })
  }).toPass()
  await box(page).press('Enter')
}

let maria = ''

test('mensagem recebida aparece sem recarregar, com selo no menu', async ({ page }) => {
  test.setTimeout(180_000)
  maria = await receive(PHONE.maria, 'Bom dia, queria marcar', 'Maria WhatsApp')
  await login(page, A)
  await page.goto('/conversas')
  await expect(item(page, 'Maria Santos')).toBeVisible({ timeout: 60_000 })
  await expect(
    page.getByTestId('sidebar-desktop').getByTestId('nav-badge-conversations'),
  ).toHaveText('1')
  // A contagem dos 6 s começa com a tela já ligada (em desenvolvimento a 1.ª carga compila).
  await page.waitForLoadState('networkidle')
  await receive(PHONE.unknown, 'Quanto custa a consulta?', 'Joana WhatsApp')
  // 5 s entre perguntas + duas idas ao servidor. No CI (produção) vale o limite do plano; em
  // desenvolvimento as idas passam de 1 s.
  await expect(item(page, 'Quanto custa a consulta?')).toBeVisible({
    timeout: process.env.CI ? 6000 : 9000,
  })
  await expect(item(page, 'Quanto custa a consulta?')).toContainText(t.noPatient)
})

test('responder: a mensagem sai pelo canal e fica "Enviada"', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, A)
  await open(page, maria)
  // Aberta a conversa, a mensagem mostrada passa a lida.
  await expect
    .poll(async () => {
      const [row] = await db<{ unread_count: number }>(
        'select unread_count from public.conversations where id = $1',
        [maria],
      )
      return row!.unread_count
    })
    .toBe(0)
  await reply(page, 'Bom dia, Maria. Temos vaga amanhã.')
  await expect(bubble(page, 'Temos vaga amanhã')).toContainText(t.status.sent, { timeout: 60_000 })
  await expect(box(page)).toHaveValue('')
  expect(waha.sentTexts().map((s) => s.text)).toContain('Bom dia, Maria. Temos vaga amanhã.')
})

test('quem só vê conversas não tem onde escrever', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, VIEWER)
  await open(page, maria)
  await expect(bubble(page, 'Bom dia, queria marcar')).toBeVisible()
  await expect(box(page)).toHaveCount(0)
  // Sem patients.view: nome do WhatsApp ou número, nunca o da ficha.
  await expect(page.getByText('Maria Santos')).toHaveCount(0)
})

test('"Para quem é?" com mãe e filho no mesmo número', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, A)
  await open(page, maria)
  const card = page.getByTestId('patient-card').first()
  await expect(card.getByText('Maria Santos', { exact: true })).toBeVisible()
  await expect(async () => {
    await card.getByLabel(t.card.subject).selectOption(PEDRO)
    await expect(card.getByText('Pedro Santos', { exact: true })).toBeVisible({ timeout: 5000 })
  }).toPass()
  const [row] = await db<{ subject_patient_id: string }>(
    'select subject_patient_id from public.conversations where id = $1',
    [maria],
  )
  expect(row!.subject_patient_id).toBe(PEDRO)
})

test('número sem cadastro vira paciente pela conversa', async ({ page }) => {
  test.setTimeout(180_000)
  const conversation = await receive(PHONE.unknown, 'Sou a Joana', 'Joana WhatsApp')
  await login(page, A)
  await open(page, conversation)
  const card = page.getByTestId('patient-card').first()
  await expect(card).toContainText(t.card.noPatientText)
  await expect(async () => {
    await card.getByRole('button', { name: t.card.register }).click()
    await expect(page.getByTestId('side-panel')).toBeVisible({ timeout: 2000 })
  }).toPass()
  const panel = page.getByTestId('side-panel')
  await expect(panel.locator('input[name="full_name"]')).toHaveValue('Joana WhatsApp')
  await expect(panel.locator('input[name="phone"]')).toHaveValue(PHONE.unknown)
  await panel.locator('input[name="full_name"]').fill('Joana Silva')
  // Abrir marca como lida e isso já relê a lista: espera passar (2 voltas de 5 s), senão o nome
  // apareceria mesmo que o cadastro não pedisse a releitura.
  await page.waitForTimeout(12_000)
  await panel.locator('button[type="submit"]').click()
  await expect(card.getByRole('link', { name: t.card.openRecord })).toBeVisible({ timeout: 60_000 })
  const rows = await db(
    'select 1 from public.patients where organization_id = $1 and phone_e164 = $2',
    [A.orgId, PHONE.unknown],
  )
  expect(rows).toHaveLength(1)
  // A lista acompanha o cadastro, sem esperar mensagem nova.
  await expect(item(page, 'Joana Silva')).toBeVisible({ timeout: 60_000 })
  await expect(item(page, 'Joana Silva')).not.toContainText(t.noPatient)
})

test('canal fora do ar: "Não enviada", e "Tentar de novo" envia quando volta', async ({ page }) => {
  test.setTimeout(180_000)
  await db(
    `insert into public.org_settings (organization_id, team_send_wait_minutes) values ($1, 0)
     on conflict (organization_id) do update set team_send_wait_minutes = 0`,
    [A.orgId],
  )
  await login(page, A)
  await open(page, maria)
  await db("update public.channels set status = 'disconnected' where id = $1", [CHANNEL_ID])
  await reply(page, 'Mensagem com o canal fora')
  const failed = bubble(page, 'Mensagem com o canal fora')
  await expect(failed).toContainText(t.status.failed, { timeout: 60_000 })
  await db("update public.channels set status = 'connected' where id = $1", [CHANNEL_ID])
  // Duplo clique: um envio só, e nenhum aviso de erro pelo segundo.
  await failed.getByRole('button', { name: t.retry }).dblclick()
  await expect(failed).toContainText(t.status.sent, { timeout: 60_000 })
  await expect(page.getByRole('alert').filter({ hasText: t.errors.notRetryable })).toHaveCount(0)
  expect(waha.sentTexts().filter((s) => s.text === 'Mensagem com o canal fora')).toHaveLength(1)
})

test('"Tentar de novo" numa mensagem antiga: o balão sai de "Não enviada"', async ({ page }) => {
  test.setTimeout(120_000)
  const conversation = await receive('+351910055103', 'Conversa comprida', 'Rui WhatsApp')
  await db(
    `insert into public.messages (organization_id, conversation_id, direction, author_kind,
       author_user_id, message_text, status, error_code, created_at)
     values ($1, $2, 'out', 'user', $3, 'Recado antigo', 'failed', 'channel_offline',
       now() - interval '1 day')`,
    [A.orgId, conversation, A.userId],
  )
  // Uma página inteira (50) depois dele: a releitura da tela já não o traz.
  await db(
    `insert into public.messages (organization_id, conversation_id, direction, author_kind,
       message_text, status, created_at)
     select $1, $2, 'in', 'contact', 'Seguinte ' || n, 'received', now() - make_interval(secs => 60 - n)
       from generate_series(1, 50) n`,
    [A.orgId, conversation],
  )
  await login(page, A)
  await open(page, conversation)
  const old = bubble(page, 'Recado antigo')
  await expect(async () => {
    // O botão some depois de carregar tudo.
    const older = page.getByRole('button', { name: t.older })
    if (await older.isVisible()) await older.click()
    await expect(old).toBeVisible({ timeout: 3000 })
  }).toPass()
  // Canal caído: fica na fila enquanto houver prazo; acabado o prazo, o balão diz que falhou.
  const wait = (minutes: number) =>
    db(
      `insert into public.org_settings (organization_id, team_send_wait_minutes) values ($1, $2)
       on conflict (organization_id) do update set team_send_wait_minutes = excluded.team_send_wait_minutes`,
      [A.orgId, minutes],
    )
  await db("update public.channels set status = 'disconnected' where id = $1", [CHANNEL_ID])
  await wait(10)
  await old.getByRole('button', { name: t.retry }).click()
  await expect(old).toContainText(t.status.queued)
  await wait(0)
  await expect(old).toContainText(t.status.failed, { timeout: 60_000 })
  await db("update public.channels set status = 'connected' where id = $1", [CHANNEL_ID])
  await old.getByRole('button', { name: t.retry }).click()
  await expect(old).toContainText(t.status.sent, { timeout: 60_000 })
  expect(waha.sentTexts().filter((s) => s.text === 'Recado antigo')).toHaveLength(1)
})

async function switchToB(context: BrowserContext) {
  const other = await context.newPage()
  await other.goto('/')
  await other.getByTestId('clinic-switcher').click()
  await other.getByRole('button', { name: B.orgName }).click()
  await expect(other.getByTestId('active-clinic-name')).toHaveText(B.orgName, { timeout: 30_000 })
  await other.close()
}

test('computador, tablet e celular sem rolagem lateral', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, A)
  await open(page, maria)
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(box(page)).toBeInViewport()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0)
    const list = page.locator(`a[href="/conversas/${maria}"]`)
    if (width === 390) await expect(list).toBeHidden()
    else await expect(list).toBeVisible()
    if (width < 1101) {
      await page.getByRole('button', { name: t.openCard }).click()
      await expect(page.getByTestId('side-panel').getByTestId('patient-card')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('side-panel')).toHaveCount(0)
    }
    await page.screenshot({ path: `test-results/inbox-conversa-${width}.png` })
  }
  await page.goto('/conversas')
  await expect(page.locator(`a[href="/conversas/${maria}"]`)).toBeVisible()
  await page.screenshot({ path: 'test-results/inbox-lista-390.png' })
})

test('tela aberta na A depois de trocar para B: recusa e nada é enviado', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000)
  await login(page, A)
  await open(page, maria)
  await switchToB(context)
  await reply(page, 'Não pode sair')
  await expect(
    page.getByRole('alert').filter({ hasText: t.errors.clinicChanged }).first(),
  ).toBeVisible()
  const rows = await db('select 1 from public.messages where message_text = $1', ['Não pode sair'])
  expect(rows).toEqual([])
})
