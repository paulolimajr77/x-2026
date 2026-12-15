// Quem cuida da conversa (2.4c), de ponta a ponta: assumir, pausar, devolver, encerrar, tempo real,
// responsáveis por número e assinatura. Supabase LOCAL, worker do webServer e WAHA de mentira.
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import pt from '../../messages/pt-PT.json' with { type: 'json' }
import { startWahaFake } from '../fixtures/waha-fake'
import { accept, confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const t = pt.inbox
const c = pt.inbox.control
const RUN = randomUUID().slice(0, 8)
const clinic = (name: string): TempMember => ({
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-comando-${name}-${RUN}`,
  orgName: `Comando ${name} ${RUN}`,
  email: `comando.${name}.${RUN}@teste24.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
})
/** Com o módulo de IA. */
const A = clinic('ia')
/** Sem o módulo de IA. */
const N = clinic('semia')
const person = (tag: string, role: string) => ({
  userId: randomUUID(),
  orgId: A.orgId,
  email: `comando.${tag}.${RUN}@teste24.local`,
  password: A.password,
  role,
})
const RITA = person('rita', 'admin')
const VIEWER = person('ver', 'So ve conversas')
const GONE = person('saiu', 'admin')
const SERVER_ID = randomUUID()
const CHANNEL_ID = randomUUID()
const CHANNEL_N = randomUUID()
const SESSION = `e2e24c_${RUN}`
const API_KEY = 'chave-ok-waha-comando-24c'
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!')

function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

let waha: Awaited<ReturnType<typeof startWahaFake>>

const name = (userId: string, full: string) =>
  db(
    `insert into public.user_profiles (user_id, full_name) values ($1, $2)
     on conflict (user_id) do update set full_name = excluded.full_name`,
    [userId, full],
  )

test.beforeAll(async () => {
  await createTempMember(A)
  await createTempMember(N)
  await db('update public.organizations set max_users = 10 where id = $1', [A.orgId])
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled) values ($1, 'ai_agent', true)`,
    [A.orgId],
  )
  await db(
    `with r as (
       insert into public.roles (organization_id, name) values ($1, $2)
       returning id, organization_id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, r.organization_id, 'ai_channels.conversations_view' from r`,
    [A.orgId, VIEWER.role],
  )
  for (const who of [RITA, VIEWER, GONE]) await addTempPerson(who)
  await name(A.userId, 'Ana Dona')
  await name(RITA.userId, 'Rita Colega')
  await name(GONE.userId, 'Saulo Antigo')
  waha = await startWahaFake(API_KEY)
  waha.addSession(SESSION)
  await db(
    `insert into app.waha_servers
       (id, name, base_url, api_key_ciphertext, max_sessions, enabled)
     values ($1, $2, $3, $4, 5, false)`,
    [SERVER_ID, `Servidor Comando ${RUN}`, waha.url, encrypt(API_KEY, `waha:${SERVER_ID}`)],
  )
  for (const [id, org, external] of [
    [CHANNEL_ID, A.orgId, SESSION],
    [CHANNEL_N, N.orgId, `${SESSION}_n`],
  ]) {
    await db(
      `insert into public.channels
         (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
       values ($1, $2, 'whatsapp_waha', 'Recepção', 'connected', $3, $4, $5)`,
      [
        id,
        org,
        external,
        randomBytes(32).toString('hex'),
        { server_id: SERVER_ID, protection: { delayReadMs: 0, delayMinMs: 0, delayMaxMs: 0 } },
      ],
    )
  }
})

test.afterAll(async () => {
  for (const org of [A.orgId, N.orgId]) {
    for (const table of ['messages', 'conversations', 'channels']) {
      await db(`delete from public.${table} where organization_id = $1`, [org])
    }
  }
  await db('delete from app.waha_servers where id = $1', [SERVER_ID])
  await removeTempMember(A)
  await removeTempMember(N)
  for (const who of [RITA, VIEWER, GONE]) {
    await db('delete from auth.users where id = $1', [who.userId])
  }
  await waha?.close()
})

let phone = 351910066000
/** Conversa nova com uma mensagem recebida. */
async function receive(text: string, channel = CHANNEL_ID): Promise<string> {
  const [row] = await db<{ conversation_id: string }>(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', $2, $3, $4, $5, 'none', null, now(), false)`,
    [channel, `+${phone++}`, `Contato ${text}`, randomUUID(), text],
  )
  return row!.conversation_id
}

async function login(page: Page, who: { email: string; password: string }, orgName = A.orgName) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(orgName, { timeout: 60_000 })
}

async function open(page: Page, conversation: string) {
  await page.goto(`/conversas/${conversation}`)
  await expect(page.getByTestId('conversation')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('conversation')).toHaveAttribute(
    'data-realtime-status',
    'subscribed',
    { timeout: 60_000 },
  )
}

const chip = (page: Page) => page.getByTestId('ai-chip')
const item = (page: Page, conversation: string) =>
  page.locator(`a[href="/conversas/${conversation}"]`)
const events = (page: Page) => page.getByTestId('thread-event')

/** Abre o menu (chip, "Atribuir" ou "…") esperando a tela ligar. */
async function choose(page: Page, trigger: ReturnType<Page['getByTestId']>, entry: string) {
  const menuItem = page.getByRole('menuitem', { name: entry })
  await expect(async () => {
    await trigger.click()
    await expect(menuItem).toBeVisible({ timeout: 2000 })
  }).toPass()
  await menuItem.click()
}
const assignButton = (page: Page) => page.getByRole('button', { name: c.assign, exact: true })

type Row = {
  assigned_user_id: string | null
  ai_paused_indefinitely: boolean
  paused: boolean
  status: string
}
const state = async (id: string) =>
  (
    await db<Row>(
      `select assigned_user_id, ai_paused_indefinitely, ai_paused_until > now() as paused, status
         from public.conversations where id = $1`,
      [id],
    )
  )[0]!
const recorded = (id: string, kind: string) =>
  db('select 1 from public.conversation_events where conversation_id = $1 and kind = $2', [
    id,
    kind,
  ])

test('pausar 30 min não põe responsável; devolver sem responsável não fala em soltar', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const conversation = await receive('Pausa curta')
  await login(page, A)
  await open(page, conversation)
  await expect(chip(page)).toHaveText(c.chipActive)
  await expect(item(page, conversation)).toContainText(t.badges.aiActive)
  await choose(page, chip(page), c.pause30)
  const until = /até \d{2}:\d{2}|amanhã/
  await expect(page.getByTestId('ai-strip')).toContainText(until, { timeout: 30_000 })
  await expect(chip(page)).toHaveText(c.chipPaused)
  await expect(item(page, conversation)).toContainText(until, { timeout: 20_000 })
  await expect(events(page)).toContainText('Ana Dona pausou a IA')
  expect(await state(conversation)).toMatchObject({ assigned_user_id: null, paused: true })
  expect(await recorded(conversation, 'ai_paused')).toHaveLength(1)
  // Na pausa com prazo: "até eu devolver" e devolver; 30 min e 2 h saem.
  await chip(page).click()
  await expect(page.getByRole('menuitem', { name: c.pause30 })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: c.pauseUntilReturn })).toBeVisible()
  const back = page.getByRole('menuitem', { name: c.resume })
  await expect(back).toContainText(c.resumeNow)
  await expect(back).not.toContainText(c.resumeReleases)
  await back.click()
  await expect(chip(page)).toHaveText(c.chipActive, { timeout: 30_000 })
  await expect(events(page).last()).toContainText('devolveu a conversa à IA')
  expect(await recorded(conversation, 'ai_resumed')).toHaveLength(1)
})

test('colega assume em outra tela: cabeçalho e fio mudam sozinhos, sem 30 min/2 h', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000)
  const conversation = await receive('Passagem')
  await login(page, A)
  await open(page, conversation)
  const other = await browser.newContext()
  const rita = await other.newPage()
  await login(rita, RITA)
  await open(rita, conversation)
  await choose(rita, assignButton(rita), 'Rita Colega')
  // Sem recarregar, na tela da Ana.
  await expect(page.getByTestId('ai-strip')).toContainText('Com Rita Colega', { timeout: 20_000 })
  await expect(events(page)).toContainText('Rita Colega assumiu a conversa', { timeout: 20_000 })
  await chip(page).click()
  await expect(page.getByRole('menuitem', { name: c.resume })).toContainText(c.resumeReleases)
  await expect(page.getByRole('menuitem', { name: c.pause30 })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: c.pauseUntilReturn })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(await state(conversation)).toMatchObject({
    assigned_user_id: RITA.userId,
    ai_paused_indefinitely: true,
  })
  expect(await recorded(conversation, 'claimed')).toHaveLength(1)
  // Quem responde pode devolver a conversa de um colega.
  await page.getByTestId('ai-strip').getByRole('button', { name: c.resume }).click()
  await expect(chip(page)).toHaveText(c.chipActive, { timeout: 30_000 })
  await expect(chip(rita)).toHaveText(c.chipActive, { timeout: 20_000 })
  expect(await state(conversation)).toMatchObject({ assigned_user_id: null })
  await other.close()
})

test('tela velha: atribuir por cima de outra pessoa avisa e relê', async ({ page }) => {
  test.setTimeout(180_000)
  const conversation = await receive('Tela velha')
  // Sem Realtime: a tela não fica sabendo.
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => void ws.close())
  await login(page, A)
  await page.goto(`/conversas/${conversation}`)
  await expect(chip(page)).toHaveText(c.chipActive, { timeout: 60_000 })
  await page.waitForLoadState('networkidle')
  await db('update public.conversations set assigned_user_id = $2 where id = $1', [
    conversation,
    RITA.userId,
  ])
  await choose(page, assignButton(page), 'Ana Dona')
  await expect(
    page.getByRole('alert').filter({ hasText: t.errors.assignmentConflict }),
  ).toBeVisible()
  await expect(page.getByTestId('ai-strip')).toContainText('Com Rita Colega')
  expect(await state(conversation)).toMatchObject({ assigned_user_id: RITA.userId })
})

test('encerrar devolve à IA por padrão; reabrir pede confirmação', async ({ page }) => {
  test.setTimeout(240_000)
  const conversation = await receive('Encerrar')
  await login(page, A)
  await open(page, conversation)
  await choose(page, assignButton(page), 'Ana Dona')
  await expect(page.getByTestId('ai-strip')).toContainText('Com Ana Dona', { timeout: 30_000 })
  await choose(page, page.getByTestId('conversation-menu'), c.close)
  await expect(confirmModal(page)).toContainText(c.resume)
  await expect(confirmModal(page).getByRole('checkbox')).toBeChecked()
  await accept(page, c.close)
  await expect(item(page, conversation)).toContainText(t.closed, { timeout: 30_000 })
  await expect(events(page).last()).toContainText('encerrou a conversa')
  expect(await state(conversation)).toMatchObject({ status: 'closed', assigned_user_id: null })
  // Atribuir encerrada reabre: a janela pergunta antes; ao cancelar, a página segue clicável.
  await choose(page, assignButton(page), 'Rita Colega')
  await expect(confirmModal(page)).toContainText(c.assignTitle)
  await page.keyboard.press('Escape')
  await expect(confirmModal(page)).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).pointerEvents))
    .toBe('auto')
  expect(await state(conversation)).toMatchObject({ status: 'closed', assigned_user_id: null })
  await choose(page, page.getByTestId('conversation-menu'), c.reopen)
  await accept(page, c.reopen)
  await expect(events(page).last()).toContainText('reabriu a conversa', { timeout: 30_000 })
  expect(await state(conversation)).toMatchObject({ status: 'open' })
  expect(await recorded(conversation, 'closed')).toHaveLength(1)
  expect(await recorded(conversation, 'reopened')).toHaveLength(1)
})

test('pausa que vence com a tela aberta volta a "IA ativa" sem recarregar', async ({ page }) => {
  test.setTimeout(180_000)
  const conversation = await receive('Vence sozinha')
  await db(
    `update public.conversations set ai_paused_until = now() + interval '30 minutes' where id = $1`,
    [conversation],
  )
  await login(page, A)
  await page.clock.install()
  await page.goto(`/conversas/${conversation}`)
  await expect(chip(page)).toHaveText(c.chipPaused, { timeout: 60_000 })
  await expect(item(page, conversation)).toContainText('IA pausada até')
  await page.waitForLoadState('networkidle')
  await page.clock.fastForward('31:00')
  await expect(chip(page)).toHaveText(c.chipActive)
  await expect(item(page, conversation)).toContainText(t.badges.aiActive)
})

test('pediu uma pessoa: a caixa abre nela e "Assumir conversa" resolve', async ({ page }) => {
  test.setTimeout(180_000)
  const conversation = await receive('Quero uma pessoa')
  await db('update public.conversations set handoff_at = now() where id = $1', [conversation])
  await login(page, A)
  await page.goto('/conversas')
  const filter = page.getByRole('button', { name: `${t.filters.waiting_human} · 1` })
  await expect(filter).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 })
  await expect(item(page, conversation)).toContainText(t.badges.waiting)
  await expect(page.getByTestId('conversation-item')).toHaveCount(1)
  await open(page, conversation)
  await expect(page.getByText(c.waitingPerson)).toBeVisible()
  const take = page.getByRole('button', { name: c.take })
  await take.dblclick()
  await expect(page.getByTestId('ai-strip')).toContainText('Com Ana Dona', { timeout: 30_000 })
  // Sem sumir a conversa aberta, ela sai do filtro.
  await db('update public.conversations set handoff_at = null where id = $1', [conversation])
  await expect(item(page, conversation)).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByTestId('conversation')).toBeVisible()
  expect(await recorded(conversation, 'claimed')).toHaveLength(1)
})

test('contato interno: marcar pede confirmação, a IA fica calada, o selo aparece e desmarcar volta', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const conversation = await receive('Fornecedor')
  await login(page, A)
  await open(page, conversation)
  await expect(chip(page)).toHaveText(c.chipActive)
  const internal = () =>
    db<{ is_internal: boolean }>(
      `select ct.is_internal from public.conversations v
         join public.contacts ct on ct.id = v.contact_id where v.id = $1`,
      [conversation],
    ).then((rows) => rows[0]!.is_internal)
  await choose(page, page.getByTestId('conversation-menu'), c.internalOn)
  // Pede confirmação: nada gravou ainda.
  expect(await internal()).toBe(false)
  await page.getByRole('button', { name: c.internalOn, exact: true }).click()
  await expect(page.getByTestId('internal-strip')).toBeVisible({ timeout: 30_000 })
  await expect(chip(page)).toHaveText(c.chipInternal)
  expect(await internal()).toBe(true)
  await choose(page, page.getByTestId('conversation-menu'), c.internalOff)
  await page.getByRole('button', { name: c.internalOff, exact: true }).click()
  await expect(page.getByTestId('internal-strip')).toHaveCount(0, { timeout: 30_000 })
  await expect(chip(page)).toHaveText(c.chipActive)
  expect(await internal()).toBe(false)
})

test('quem só vê conversas vê o estado, sem botões', async ({ page }) => {
  test.setTimeout(120_000)
  const conversation = await receive('So olhar')
  await db(
    `update public.conversations set ai_paused_until = now() + interval '2 hours' where id = $1`,
    [conversation],
  )
  await login(page, VIEWER)
  await open(page, conversation)
  await expect(chip(page)).toHaveText(c.chipPaused)
  await expect(page.getByTestId('ai-strip')).toContainText('IA pausada até')
  await expect(page.getByRole('button', { name: c.resume })).toHaveCount(0)
  await expect(assignButton(page)).toHaveCount(0)
  await expect(page.getByTestId('conversation-menu')).toHaveCount(0)
  await page.goto('/configuracoes/atendimento')
  await expect(page.getByTestId('service-settings')).toHaveCount(0)
  await expect(page.getByRole('switch')).toHaveCount(0)
})

test('clínica sem módulo de IA não vê nada de IA', async ({ page }) => {
  test.setTimeout(120_000)
  const conversation = await receive('Sem modulo', CHANNEL_N)
  await db(
    `update public.conversations set ai_paused_until = now() + interval '1 hour', handoff_at = now()
      where id = $1`,
    [conversation],
  )
  await login(page, N, N.orgName)
  await open(page, conversation)
  await expect(assignButton(page)).toBeVisible()
  await expect(page.getByTestId('conversation-menu')).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
  await expect(page.getByTestId('ai-strip')).toHaveCount(0)
  await expect(page.getByText(c.waitingPerson)).toHaveCount(0)
  await expect(page.getByRole('button', { name: t.filters.ai_paused })).toHaveCount(0)
  await expect(page.getByRole('button', { name: t.filters.waiting_human })).toHaveCount(0)
  await expect(item(page, conversation)).not.toContainText('IA')
  await choose(page, page.getByTestId('conversation-menu'), c.close)
  await expect(confirmModal(page).getByRole('checkbox')).toHaveCount(0)
})

test('responsáveis por número: quem saiu some ao guardar, sem erro', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page, A)
  await page.goto('/ia/canais')
  const line = page.getByTestId('channel-responsibles')
  await expect(line).toContainText(pt.whatsappChannels.responsibles.everyone, { timeout: 60_000 })
  await db(
    `insert into public.channel_responsibles (organization_id, channel_id, user_id)
     values ($1, $2, $3)`,
    [A.orgId, CHANNEL_ID, GONE.userId],
  )
  await db(`update public.memberships set status = 'inactive' where user_id = $1`, [GONE.userId])
  await page.reload()
  await expect(line).toContainText(pt.whatsappChannels.responsibles.noneActive)
  const dialog = page.getByTestId('responsibles-dialog')
  await expect(async () => {
    await page.getByTestId('edit-responsibles').click()
    await expect(dialog).toBeVisible({ timeout: 2000 })
  }).toPass()
  await expect(dialog).not.toContainText('Saulo Antigo')
  await dialog.getByRole('checkbox', { name: 'Rita Colega' }).check()
  await dialog.getByRole('button', { name: pt.whatsappChannels.responsibles.save }).click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  await expect(line).toContainText('Rita Colega')
  const rows = await db<{ user_id: string }>(
    'select user_id from public.channel_responsibles where channel_id = $1',
    [CHANNEL_ID],
  )
  expect(rows).toEqual([{ user_id: RITA.userId }])
})

test('assinatura ligada em Definições chega ao WhatsApp com o nome', async ({ page }) => {
  test.setTimeout(180_000)
  await db(
    `update public.business_hours set is_open = true, opens_at = '00:00', closes_at = '23:59'
      where organization_id = $1`,
    [A.orgId],
  )
  await login(page, A)
  await page.goto('/configuracoes/atendimento')
  const card = page.getByTestId('service-settings')
  const toggle = card.getByRole('switch')
  await expect(async () => {
    await toggle.click()
    await expect(toggle).toBeChecked({ timeout: 1000 })
  }).toPass()
  await card.getByRole('button', { name: pt.serviceSettings.save }).click()
  await expect(card.getByRole('status')).toHaveText(pt.serviceSettings.saved, { timeout: 30_000 })
  const conversation = await receive('Assinada')
  await open(page, conversation)
  const box = page.getByLabel(t.composer.label)
  await expect(async () => {
    await box.fill('Confirmado para quinta')
    await expect(page.getByRole('button', { name: t.composer.send })).toBeEnabled({ timeout: 1000 })
  }).toPass()
  await box.press('Enter')
  await expect
    .poll(() => waha.sentTexts().map((s) => s.text), { timeout: 60_000 })
    .toContain('*Ana Dona*\nConfirmado para quinta')
})

test('nome longo e telas estreitas sem rolagem lateral', async ({ page }) => {
  test.setTimeout(180_000)
  const conversation = await receive('Largura')
  await name(RITA.userId, 'Rita Maria da Conceição Albuquerque de Vasconcelos e Sá Menezes')
  await db('update public.conversations set assigned_user_id = $2 where id = $1', [
    conversation,
    RITA.userId,
  ])
  await login(page, A)
  await open(page, conversation)
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(assignButton(page)).toBeInViewport()
    await expect(chip(page)).toBeInViewport()
    await expect(page.getByTestId('conversation-menu')).toBeInViewport()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0)
    // Abaixo do computador, o botão da ficha fica na linha do nome, não solto embaixo.
    if (width < 1440) {
      const top = async (locator: ReturnType<Page['getByTestId']>) =>
        (await locator.boundingBox())!.y
      const card = page.getByRole('button', { name: t.openCard })
      expect(await top(card)).toBeLessThan(await top(assignButton(page)))
    }
    await page.screenshot({ path: `test-results/comando-${width}.png` })
  }
  await page.goto('/conversas')
  await expect(item(page, conversation)).toBeVisible()
  await page.screenshot({ path: 'test-results/comando-lista-390.png' })
})
