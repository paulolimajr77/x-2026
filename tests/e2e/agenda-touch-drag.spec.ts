// 1.47 C1: arrastar a marcação com o dedo no celular (toque de verdade pelo protocolo do Chrome).
// Segurar e mover arrasta; deslizar rápido rola a grade e não arrasta. Clínica própria; 15/03/2027.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1a47c000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a47c000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-touch-drag',
  orgName: 'Clínica E2E Dedo na agenda',
  email: 'touch-drag-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Dedo',
}
const PAULO = {
  userId: '1a47c000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'touch-drag-2.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Dedo',
  collaboratorType: 'health_professional' as const,
}
async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}
const SERVICE = '1a47c000-0000-4000-8000-0000000000e1'
const PATIENT = '1a47c000-0000-4000-8000-0000000000f1'
const APPT = '1a47c000-0000-4000-8000-0000000000b1'

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Osteopatia Dedo', 60, true, 6000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
       values ($1, $2, 'Marta Dedo Teste', '+351912471001')`,
    [PATIENT, ORG],
  )
  await resetAppointment()
})
test.afterAll(cleanup)

async function resetAppointment() {
  await db('delete from public.appointments where id = $1', [APPT])
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
       values ($1, $2, $3, $4, $5, '2027-03-15T11:00:00Z', 60, 'single', 6000, 'scheduled')`,
    [APPT, ORG, PATIENT, SERVICE, PAULO.userId],
  )
}

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 90_000 })
}

const startsAt = () =>
  db<{ starts: string }>(
    'select starts_at::text as starts from public.appointments where id = $1 and organization_id = $2',
    [APPT, ORG],
  ).then((rows) => new Date(rows[0].starts).toISOString())

type Pt = { x: number; y: number }
// Um dedo só, numa sessão só (o Chrome guarda o toque em andamento por sessão).
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Pt) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [],
    })
  return {
    down: (p: Pt) => send('touchStart', p),
    move: (p: Pt) => send('touchMove', p),
    up: () => send('touchEnd'),
  }
}

async function cardCenter(page: Page): Promise<Pt> {
  const card = page.getByTestId('appointment-card')
  await expect(card).toHaveCount(1)
  // O cartão fica no alto da tela: perto da borda de baixo a página rola sozinha durante o arrasto.
  await card.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 220))
  const box = (await card.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + 14 }
}

test.beforeEach(async ({ page }) => {
  await resetAppointment()
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-15')
  // Dedo antes de a página terminar de abrir não chega à página (o Chrome ainda não sabe quem escuta o toque).
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(3000)
})

test('segurar o cartão e mover o dedo arrasta a marcação', async ({ page }) => {
  const from = await cardCenter(page)
  const f = await finger(page)
  await f.down(from)
  await page.waitForTimeout(450)
  for (let dy = 10; dy <= 128; dy += 10) await f.move({ x: from.x, y: from.y + dy })
  await f.move({ x: from.x, y: from.y + 128 })
  await f.up()
  await expect(page.getByTestId('agenda-notice')).toHaveText(ptPT.agenda.move.moved)
  expect(await startsAt()).toBe('2027-03-15T13:00:00.000Z')
})

test('deslizar rápido não arrasta a marcação', async ({ page }) => {
  const from = await cardCenter(page)
  const f = await finger(page)
  await f.down(from)
  for (let dy = 10; dy <= 128; dy += 10) await f.move({ x: from.x, y: from.y + dy })
  await f.up()
  await page.waitForTimeout(800)
  expect(await startsAt()).toBe('2027-03-15T11:00:00.000Z')
  await expect(page.getByTestId('agenda-notice')).toHaveCount(0)
})

test('tocar rápido abre o painel', async ({ page }) => {
  const from = await cardCenter(page)
  await page.touchscreen.tap(from.x, from.y)
  await expect(page.getByTestId('side-panel')).toBeVisible()
})

test('dedo que treme 10 px ao segurar (aparelho lento) ainda arrasta', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const from = await cardCenter(page)
  const f = await finger(page)
  await f.down(from)
  for (let i = 0; i < 6; i++) {
    await f.move({ x: from.x + (i % 2 ? 10 : -10), y: from.y + (i % 2 ? -10 : 10) })
    await page.waitForTimeout(80)
  }
  for (let dy = 10; dy <= 128; dy += 10) await f.move({ x: from.x, y: from.y + dy })
  await f.up()
  await expect(page.getByTestId('agenda-notice')).toHaveText(ptPT.agenda.move.moved)
  expect(await startsAt()).toBe('2027-03-15T13:00:00.000Z')
})

test('no celular a grade diz "Segure e arraste para mover"', async ({ page }) => {
  const hint = page.getByTestId('agenda-touch-hint')
  await expect(hint).toBeVisible()
  await expect(hint).toHaveText(ptPT.agenda.touchHint)
})

test('cartão arrastável não seleciona texto e não abre menu ao segurar (Android)', async ({
  page,
}) => {
  const card = page.getByTestId('appointment-card')
  await expect(card).toHaveCount(1)
  const r = await card.evaluate((el) => {
    const inner = el.querySelector('span') as HTMLElement
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    inner.dispatchEvent(ev)
    return {
      card: getComputedStyle(el).userSelect,
      inner: getComputedStyle(inner).userSelect,
      prevented: ev.defaultPrevented,
    }
  })
  expect(r).toEqual({ card: 'none', inner: 'none', prevented: true })
})

test('cartão que não se move continua selecionável e com o menu normal', async ({ page }) => {
  await db('update public.appointments set status = $2 where id = $1', [APPT, 'done'])
  await page.reload()
  const card = page.getByTestId('appointment-card')
  await expect(card).toHaveCount(1)
  const prevented = await card.evaluate((el) => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el.querySelector('span')!.dispatchEvent(ev)
    return ev.defaultPrevented
  })
  expect(prevented).toBe(false)
  expect(await card.evaluate((el) => getComputedStyle(el).userSelect)).not.toBe('none')
})
