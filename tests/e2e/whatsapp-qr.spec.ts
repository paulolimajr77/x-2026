// WhatsApp por QR code (2.2) contra o Supabase LOCAL, com um WAHA de mentira em 127.0.0.1.
// app.waha_servers é global: só este arquivo grava nela e apaga o que gravou. Telefones fictícios.
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import { startWahaFake } from '../fixtures/waha-fake'
import { confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const PLATFORM_ID = 'e2220000-0000-4000-8000-0000000000f1'
const PLATFORM_EMAIL = 'plataforma.waha@teste222.local'
const SERVER = 'Servidor E2E'
const CHANNEL = 'Canal E2E'
const API_KEY = 'chave-ok-waha-segredo-7788'
const URL_PATH = '/ia/canais'
const NO_MODULE: TempMember = {
  userId: 'e2220000-0000-4000-8000-000000000001',
  orgId: 'e2220000-0000-4000-8000-00000000000a',
  slug: 'e2e-waha-sem-modulo',
  orgName: 'WAHA Sem Módulo',
  email: 'waha.sem@teste222.local',
  password: PASSWORD,
  role: 'admin',
}

let waha: Awaited<ReturnType<typeof startWahaFake>>

/** Apaga o canal do teste (e o que entrou por ele) e o servidor falso. */
async function clean() {
  const channels = `select id from public.channels where name = '${CHANNEL}'`
  await db(`delete from public.messages where conversation_id in
    (select id from public.conversations where channel_id in (${channels}))`)
  const contacts = await db<{ contact_id: string }>(
    `delete from public.conversations where channel_id in (${channels}) returning contact_id`,
  )
  await db('delete from public.contacts where id = any($1::uuid[])', [
    contacts.map((c) => c.contact_id),
  ])
  await db(`delete from public.channel_events where channel_id in (${channels})`)
  await db(`delete from public.channels where name = $1`, [CHANNEL])
  await db(`delete from app.waha_servers where name = $1`, [SERVER])
}

test.beforeAll(async () => {
  await clean()
  await createTempMember(NO_MODULE)
  waha = await startWahaFake(API_KEY)
})

test.afterAll(async () => {
  await clean()
  await removeTempMember(NO_MODULE)
  await waha?.close()
})

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 60_000 })
}

const counts = async () =>
  (
    await db<{ conversations: number; messages: number }>(
      `select count(distinct v.id)::int as conversations, count(m.id)::int as messages
         from public.channels c
         join public.conversations v on v.channel_id = c.id
         left join public.messages m on m.conversation_id = v.id
        where c.name = $1`,
      [CHANNEL],
    )
  )[0]

// Aqui porque este arquivo é o dono de app.waha_servers: antes do cadastro não há servidor nenhum.
test('sem servidor, /admin/waha mostra os passos e o formulário já vem preenchido', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await ensurePlatformAdmin(PLATFORM_ID, PLATFORM_EMAIL)
  await platformLoginWithMfa(page, PLATFORM_ID, PLATFORM_EMAIL)
  await page.goto('/admin/waha')
  await expect(page.getByTestId('waha-steps')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('waha-new').click()
  await expect(page.getByTestId('waha-server-name')).toHaveValue('Servidor 1')
  await expect(page.getByTestId('waha-server-url')).toHaveValue('http://clinic-ai-waha:3000')
  await expect(page.getByTestId('waha-server-max')).toHaveValue('20')
  await expect(page.getByTestId('waha-server-key')).toHaveValue('')
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByTestId('waha-steps')).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width}px`,
    ).toBeLessThanOrEqual(0)
  }
})

test('plataforma cadastra o servidor WAHA', async ({ page }) => {
  test.setTimeout(180_000)
  await ensurePlatformAdmin(PLATFORM_ID, PLATFORM_EMAIL)
  await platformLoginWithMfa(page, PLATFORM_ID, PLATFORM_EMAIL)
  await page.getByTestId('admin-nav-waha').click()
  await expect(page).toHaveURL(/\/admin\/waha$/, { timeout: 60_000 })

  await page.getByTestId('waha-new').click()
  await page.getByTestId('waha-server-name').fill(SERVER)
  await page.getByTestId('waha-server-url').fill(waha.url)
  await page.getByTestId('waha-server-key').fill(API_KEY)
  await page.getByTestId('waha-server-max').fill('5')
  await page.getByTestId('waha-server-save').click()
  const row = page.getByTestId('waha-server-row').filter({ hasText: SERVER })
  await expect(row).toContainText('7788')

  // Exigir assinatura num servidor salvo: só pelo cartão, e nada grava antes de confirmar.
  const signs = row.getByRole('switch', { name: ptBR.adminWaha.signsCard })
  await signs.click()
  await page.getByTestId('confirm-dialog').getByRole('button', { name: ptBR.shell.cancel }).click()
  await expect(signs).not.toBeChecked()
  await row.getByTestId('waha-server-menu').click()
  await page.getByRole('menuitem', { name: ptBR.adminWaha.edit }).click()
  await expect(page.getByTestId('waha-server-name')).toHaveValue(SERVER)
  await expect(page.getByTestId('waha-server-signs')).toHaveCount(0)

  // Desligar a exigência também pede confirmação.
  await db('update app.waha_servers set signs_webhooks = true where name = $1', [SERVER])
  await page.reload()
  await signs.click()
  await page.getByTestId('confirm-dialog').getByRole('button', { name: ptBR.shell.cancel }).click()
  await expect(signs).toBeChecked()
  await db('update app.waha_servers set signs_webhooks = false where name = $1', [SERVER])
  await page.reload()
  expect(await page.content()).not.toContain(API_KEY)

  const [saved] = await db<{ api_key_ciphertext: string }>(
    'select api_key_ciphertext from app.waha_servers where name = $1',
    [SERVER],
  )
  expect(saved.api_key_ciphertext.startsWith('v1.')).toBe(true)
  expect(saved.api_key_ciphertext).not.toContain(API_KEY)
})

test('admin conecta por QR, recebe mensagens e desconecta', async ({ page, baseURL }) => {
  test.setTimeout(240_000)
  const app = baseURL!
  await login(page, 'admin.pt@teste.local')
  await page.goto(URL_PATH)

  await page.getByTestId('connect-whatsapp').click()
  await page.getByTestId('connect-qr').click()
  await page.getByTestId('connect-continue').click()
  // O contrato não dá testid ao campo do nome: este é o que o teste pede.
  await page.getByTestId('channel-name').fill(CHANNEL)
  await expect(page.getByTestId('connect-submit')).toBeDisabled()
  await page.getByTestId('risk-accept').check()
  await page.getByTestId('connect-submit').click()
  await expect(page.getByTestId('qr-image')).toBeVisible({ timeout: 60_000 })
  expect(waha.sessionNames()).toHaveLength(1)
  const name = waha.sessionNames()[0]!
  expect(name).toMatch(/^c[0-9a-f]{8}_[0-9a-f]{8}$/)

  // Espera a primeira consulta da lista terminar: só depois o estado muda por fora.
  const polled = page.waitForResponse((r) => r.request().method() === 'POST', { timeout: 60_000 })
  await page.goto(URL_PATH)
  const row = page.getByTestId('channel-row').filter({ hasText: CHANNEL })
  await expect(row).toHaveAttribute('data-status', 'connecting')
  await polled
  // O banco muda por fora (aviso do WAHA, outra aba) com a lista aberta: ela tem de acompanhar.
  await db(
    "update public.channels set status = 'connected', phone_e164 = '+351910000001' where name = $1",
    [CHANNEL],
  )
  waha.setStatus(name, 'WORKING')
  await expect(row).toHaveAttribute('data-status', 'connected', { timeout: 60_000 })
  await expect(row.getByTestId('channel-status')).toHaveText('Ligado')
  await expect(row.getByTestId('channel-phone')).toHaveText('+351 910 000 001')

  const patient = { id: '3EB0E2E1', from: '351910000002@c.us', body: 'Olá' }
  expect(await waha.sendInbound(app, name, patient)).toBe(200)
  await expect.poll(counts).toEqual({ conversations: 1, messages: 1 })
  expect(await waha.sendInbound(app, name, patient)).toBe(200)
  expect(await counts()).toEqual({ conversations: 1, messages: 1 })

  expect(await waha.sendInbound(app, name, { ...patient, id: '3EB0E2E2' }, 'wrong')).toBe(401)
  await db('update app.waha_servers set signs_webhooks = true where name = $1', [SERVER])
  expect(await waha.sendInbound(app, name, { ...patient, id: '3EB0E2E3' }, 'none')).toBe(401)
  expect(await counts()).toEqual({ conversations: 1, messages: 1 })

  const lid = {
    id: '3EB0E2E4',
    from: '111111111111111@lid',
    body: 'Sou eu',
    remoteJidAlt: '351910000003@s.whatsapp.net',
  }
  expect(await waha.sendInbound(app, name, lid)).toBe(200)
  await expect.poll(counts).toEqual({ conversations: 2, messages: 2 })
  expect(
    await db(
      `select ct.address from public.contacts ct
         join public.conversations v on v.contact_id = ct.id
         join public.channels c on c.id = v.channel_id
        where c.name = $1 order by ct.address`,
      [CHANNEL],
    ),
  ).toEqual([{ address: '+351910000002' }, { address: '+351910000003' }])

  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    await expect(row).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width}px`,
    ).toBeLessThanOrEqual(0)
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  await row.getByTestId('channel-menu').click()
  await page.getByTestId('disconnect-action').click()
  await confirmModal(page)
    .getByRole('button', { name: /Desconectar|Desligar/ })
    .click()
  await expect(row.getByTestId('channel-status')).toHaveText('Desligado', { timeout: 60_000 })
  await expect.poll(() => waha.sessionNames()).toEqual([])
  expect(await counts()).toEqual({ conversations: 2, messages: 2 })
})

test('admin religa o número desligado: mesmo canal, QR de novo, conversas mantidas', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const channel = () =>
    db<{ id: string; external_id: string; status: string }>(
      'select id, external_id, status from public.channels where name = $1',
      [CHANNEL],
    )
  const [before] = await channel()
  expect(before!.status).toBe('disabled')

  await login(page, 'admin.pt@teste.local')
  await page.goto(URL_PATH)
  const row = page.getByTestId('channel-row').filter({ hasText: CHANNEL })
  await expect(row.getByTestId('reenable-channel')).toHaveText('Religar')
  // Só a primeira frase: a segunda pode mudar entre pt-BR e pt-PT.
  await expect(row).toContainText(
    'Religa este número com o mesmo nome e a mesma proteção de envio.',
  )

  await row.getByTestId('reenable-channel').click()
  const dialog = page.getByTestId('confirm-dialog')
  await expect(dialog.getByTestId('confirm-dialog-yes')).toBeDisabled()
  expect(await channel()).toEqual([before])
  await dialog.getByTestId('risk-accept').check()
  await dialog.getByTestId('confirm-dialog-yes').click()

  await expect(page.getByTestId('qr-image')).toBeVisible({ timeout: 60_000 })
  expect(waha.sessionNames()).toEqual([before!.external_id])
  expect(await channel()).toEqual([{ ...before, status: 'connecting' }])
  expect(await counts()).toEqual({ conversations: 2, messages: 2 })

  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByTestId('qr-image')).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width}px`,
    ).toBeLessThanOrEqual(0)
  }
})

test('religar na mesma tela: o cartão sai de "A ligar" sem recarregar', async ({ page }) => {
  test.setTimeout(240_000)
  const [channel] = await db<{ external_id: string }>(
    'select external_id from public.channels where name = $1',
    [CHANNEL],
  )
  // Como o aviso do WAHA: o banco vira "connected" sem o app redesenhar nada.
  const connect = async () => {
    await db(
      "update public.channels set status = 'connected', phone_e164 = '+351910000001' where name = $1",
      [CHANNEL],
    )
    waha.setStatus(channel!.external_id, 'WORKING')
  }
  await connect()

  await login(page, 'admin.pt@teste.local')
  const checked = page.waitForResponse((r) => r.request().method() === 'POST', { timeout: 60_000 })
  await page.goto(URL_PATH)
  // A lista confere uma vez o canal ligado: é essa resposta que ficava guardada.
  await checked
  const row = page.getByTestId('channel-row').filter({ hasText: CHANNEL })

  // Atrasa a resposta para dar tempo de ver o aviso de "a desligar".
  await page.route('**/ia/canais', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 1_500))
    await route.continue()
  })
  await row.getByTestId('channel-menu').click()
  await page.getByTestId('disconnect-action').click()
  await confirmModal(page)
    .getByRole('button', { name: /Desconectar|Desligar/ })
    .click()
  await expect(row.getByTestId('channel-disconnecting')).toHaveText('A desligar…')
  await expect(row).toHaveAttribute('data-status', 'disabled', { timeout: 60_000 })
  await expect(row.getByTestId('channel-disconnecting')).toHaveCount(0)
  await page.unroute('**/ia/canais')

  await row.getByTestId('reenable-channel').click()
  const dialog = page.getByTestId('confirm-dialog')
  await dialog.getByTestId('risk-accept').check()
  await dialog.getByTestId('confirm-dialog-yes').click()
  await expect(page.getByTestId('qr-image')).toBeVisible({ timeout: 60_000 })
  // Na vida real o celular leva um tempo: os redesenhos do "Religar" terminam antes.
  await page.waitForTimeout(8_000)

  await connect()
  await page.getByRole('button', { name: 'Concluir' }).click({ timeout: 60_000 })
  await expect(row).toHaveAttribute('data-status', 'connected', { timeout: 30_000 })
  await expect(row.getByTestId('channel-phone')).toHaveText('+351 910 000 001')
})

test('profissional sem permissão recebe 404', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, 'prof.pt@teste.local')
  expect((await page.goto(URL_PATH))?.status()).toBe(404)
})

test('clínica sem nenhum módulo vê o item e a tela de Canais', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page, NO_MODULE.email)
  await expect(page.getByTestId('sidebar-desktop').getByTestId('nav-channels')).toBeVisible()
  expect((await page.goto(URL_PATH))?.status()).toBe(200)
  await expect(page.getByTestId('connect-whatsapp')).toBeVisible()
})
