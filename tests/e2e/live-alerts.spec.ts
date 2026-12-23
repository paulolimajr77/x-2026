// 2.4n: avisos ao vivo em qualquer tela (número do menu, aviso no canto, título da aba), no
// Supabase LOCAL. A tela sai de Conversas e o número continua mudando sem recarregar.
import { randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const RUN = randomUUID().slice(0, 8)
const clinic = (name: string): TempMember => ({
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-avisos-${name}-${RUN}`,
  orgName: `Avisos ${name} ${RUN}`,
  email: `avisos.${name}.${RUN}@teste24.local`,
  password: 'senha-dev-local-123',
  role: 'admin',
})
const A = clinic('a')
const B = clinic('b')
const CHANNEL_A = randomUUID()
const CHANNEL_B = randomUUID()

async function channel(id: string, orgId: string) {
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Recepção', 'connected', $3, $4, '{}')`,
    [id, orgId, `e2e_${id.slice(0, 8)}`, randomBytes(32).toString('hex')],
  )
}

test.beforeAll(async () => {
  await createTempMember(A)
  await createTempMember(B)
  await channel(CHANNEL_A, A.orgId)
  await channel(CHANNEL_B, B.orgId)
})

test.afterAll(async () => {
  for (const org of [A.orgId, B.orgId]) {
    for (const table of ['messages', 'conversations', 'channels']) {
      await db(`delete from public.${table} where organization_id = $1`, [org])
    }
  }
  await removeTempMember(A)
  await removeTempMember(B)
})

async function receive(channelId: string, phone: string, text: string, name: string) {
  const [row] = await db<{ conversation_id: string }>(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', $2, $3, $4, $5, 'none', null, now(), false)`,
    [channelId, phone, name, randomUUID(), text],
  )
  return row!.conversation_id
}

async function login(page: Page, who: TempMember) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
}

const badge = (page: Page) => page.getByTestId('nav-badge-conversations')

test('o arquivo do aviso do navegador responde sem login e como JavaScript', async ({
  request,
}) => {
  const res = await request.get('/notify-sw.js', { maxRedirects: 0 })
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toContain('javascript')
})

test('as rotas de aviso sem sessão respondem 401, não o login', async ({ request }) => {
  const res = await request.get('/api/v1/inbox/badge', { maxRedirects: 0 })
  expect(res.status()).toBe(401)
})

for (const size of [
  { name: 'computador', width: 1280, height: 800 },
  { name: '390 px', width: 390, height: 800 },
]) {
  test(`fora de Conversas o número muda, o aviso aparece e o título ganha (n) — ${size.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await login(page, A)
    await page.goto('/agenda')
    // A casca ligou o Realtime: espera o selo vazio e a assinatura.
    await expect(badge(page)).toHaveCount(0)
    await page.waitForTimeout(2500)
    const phone = `+3519${Math.floor(10_000_000 + Math.random() * 89_999_999)}`
    await receive(CHANNEL_A, phone, 'Boa tarde, queria marcar uma consulta', 'Carla Teste')
    if (size.width >= 768) {
      await expect(badge(page)).toHaveText('1', { timeout: 30_000 })
      await expect(page).toHaveTitle(/^\(1\) /)
    }
    // O aviso no canto, com nome e texto, em qualquer largura.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Carla Teste' })
    await expect(toast).toBeVisible({ timeout: 30_000 })
    await expect(toast).toContainText('Boa tarde, queria marcar')
    // Canto inferior direito (ORDENS 52); no celular, a largura toda com 12 px de cada lado.
    await expect
      .poll(async () => {
        const box = (await toast.boundingBox())!
        const right = Math.round(size.width - box.x - box.width)
        const side = size.width >= 768 ? box.x > size.width / 2 : Math.round(box.x) === 12
        return [side, right <= 24, box.y > size.height / 2]
      })
      .toEqual([true, true, true])
  })
}

test('outra clínica não faz o selo nem o aviso da A mexer', async ({ page }) => {
  await login(page, B)
  await page.goto('/agenda')
  await page.waitForTimeout(2500)
  const before = await badge(page).count()
  await receive(CHANNEL_A, '+351910099001', 'Mensagem só da clínica A', 'Pessoa da A')
  await page.waitForTimeout(4000)
  expect(await badge(page).count()).toBe(before)
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Pessoa da A' })).toHaveCount(
    0,
  )
  await receive(CHANNEL_B, '+351910099002', 'Mensagem da clínica B', 'Pessoa da B')
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Pessoa da B' })).toBeVisible({
    timeout: 30_000,
  })
})

// 2.4n PR C (ORDENS 52): o aviso no canto direito não cobre o rodapé de um painel nem a caixa de
// escrever, e mexer nele não fecha o painel.
const footer = (page: Page) => page.locator('[data-slot="sheet-footer"]')
const toastOf = (page: Page, name: string) =>
  page.locator('[data-sonner-toast]').filter({ hasText: name })
const phone = () => `+3519${Math.floor(10_000_000 + Math.random() * 89_999_999)}`

/** Quanto o aviso passa do topo de `target` (≤ 0 = inteiro acima). */
const overlap = async (page: Page, name: string, target: Locator) => {
  const [toast, box] = [await toastOf(page, name).boundingBox(), await target.boundingBox()]
  return toast && box ? Math.round(toast.y + toast.height - box.y) : Number.NaN
}

/** O clique no meio do botão chega nele (nada por cima). */
const receivesClick = (button: Locator) =>
  button.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })

async function openAgenda(page: Page) {
  await login(page, A)
  await page.goto('/agenda')
  await expect(page.getByRole('button', { name: ptPT.agenda.schedule.button })).toBeVisible({
    timeout: 60_000,
  })
  await page.waitForTimeout(2500)
}

const openPanel = async (page: Page) => {
  await page.getByRole('button', { name: ptPT.agenda.schedule.button }).click()
  await expect(page.getByTestId('side-panel')).toBeVisible()
}

for (const size of [
  { name: 'computador', width: 1280, height: 800 },
  { name: '390 px', width: 390, height: 800 },
]) {
  test(`com o painel aberto o aviso fica acima do rodapé e o "×" não fecha o painel — ${size.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await openAgenda(page)
    await openPanel(page)
    const typed = page.getByTestId('side-panel').locator('input[type="search"]')
    await typed.first().fill('Texto que não se perde')
    const name = `Painel ${size.width}`
    await receive(CHANNEL_A, phone(), 'Mensagem comprida '.repeat(20), name)
    await expect(toastOf(page, name)).toBeVisible({ timeout: 30_000 })
    // Parado em cima, o aviso não some no meio das medidas.
    await toastOf(page, name).hover()
    await expect.poll(() => overlap(page, name, footer(page))).toBeLessThanOrEqual(0)
    const save = footer(page).getByRole('button').last()
    expect(await receivesClick(save)).toBe(true)
    await toastOf(page, name).locator('[data-close-button]').click()
    await expect(toastOf(page, name)).toHaveCount(0)
    await expect(page.getByTestId('side-panel')).toBeVisible()
    await expect(typed.first()).toHaveValue('Texto que não se perde')
  })

  test(`o aviso que já estava na tela sobe com o painel e desce ao fechar — ${size.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await openAgenda(page)
    const name = `Antes ${size.width}`
    await receive(CHANNEL_A, phone(), 'Chegou antes do painel', name)
    const toast = toastOf(page, name)
    await expect(toast).toBeVisible({ timeout: 30_000 })
    const bottomGap = async () => {
      const box = await toast.boundingBox()
      return box ? Math.round(size.height - box.y - box.height) : Number.NaN
    }
    await expect.poll(bottomGap).toBeLessThanOrEqual(20)
    await openPanel(page)
    await toast.hover()
    await expect.poll(() => overlap(page, name, footer(page))).toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('side-panel')).toHaveCount(0)
    await expect.poll(bottomGap).toBeLessThanOrEqual(20)
  })

  test(`em Conversas o aviso não cobre "Enviar" — ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    const open = await receive(CHANNEL_A, phone(), 'Conversa aberta', `Aberta ${size.width}`)
    await login(page, A)
    await page.goto(`/conversas/${open}`)
    const send = page.getByRole('button', { name: ptPT.inbox.composer.send })
    await expect(send).toBeVisible({ timeout: 60_000 })
    await page.waitForTimeout(2500)
    const name = `Outra ${size.width}`
    await receive(CHANNEL_A, phone(), 'Enquanto você escreve', name)
    await expect(toastOf(page, name)).toBeVisible({ timeout: 30_000 })
    await toastOf(page, name).hover()
    await expect.poll(() => overlap(page, name, send)).toBeLessThanOrEqual(0)
  })
}
