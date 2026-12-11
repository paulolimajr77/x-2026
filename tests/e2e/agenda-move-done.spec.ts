// 1.44: atendimento Realizado não se arrasta na agenda; Agendado continua arrastável (controle).
// Só roda no CI. Clínica própria; segunda-feira, 15/03/2027; dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1a44a000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a44a000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-move-done',
  orgName: 'Clínica E2E Realizado não arrasta',
  email: 'move-done-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Realizado',
}
const PAULO = {
  userId: '1a44a000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'move-done-2.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Realizado',
  collaboratorType: 'health_professional' as const,
}
async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}
const SERVICE = '1a44a000-0000-4000-8000-0000000000e1'
const PATIENT_DONE = '1a44a000-0000-4000-8000-0000000000f1'
const PATIENT_OPEN = '1a44a000-0000-4000-8000-0000000000f2'
const DONE = '1a44a000-0000-4000-8000-0000000000b1'
const OPEN = '1a44a000-0000-4000-8000-0000000000b2'

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Osteopatia Realizado', 60, true, 6000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164) values
       ($1, $3, 'Joana Realizada Teste', '+351912441001'),
       ($2, $3, 'Marta Agendada Teste', '+351912441002')`,
    [PATIENT_DONE, PATIENT_OPEN, ORG],
  )
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status) values
       ($1, $3, $4, $5, $6, '2027-03-15T09:00:00Z', 60, 'single', 6000, 'done'),
       ($2, $3, $7, $5, $6, '2027-03-15T11:00:00Z', 60, 'single', 6000, 'scheduled')`,
    [DONE, OPEN, ORG, PATIENT_DONE, SERVICE, PAULO.userId, PATIENT_OPEN],
  )
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const startsAt = (id: string) =>
  db<{ starts: string }>(
    'select starts_at::text as starts from public.appointments where id = $1 and organization_id = $2',
    [id, ORG],
  ).then((rows) => new Date(rows[0].starts).toISOString())

async function dragCard(page: Page, name: string, dy: number) {
  const card = page.getByTestId('appointment-card').filter({ hasText: name })
  // A página pode recriar o cartão logo depois de abrir: tenta de novo até ele ficar estável.
  let box: Awaited<ReturnType<typeof card.boundingBox>> = null
  await expect(async () => {
    await card.scrollIntoViewIfNeeded({ timeout: 2000 })
    box = await card.boundingBox()
    expect(box).not.toBeNull()
  }).toPass()
  const x = box!.x + box!.width / 2
  const y = box!.y + 12
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await page.mouse.move(x, y + dy, { steps: 12 })
  await page.mouse.up()
}

test('arrastar o Realizado não muda o horário; arrastar o Agendado muda', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 1400 })
  await page.goto('/agenda?v=day&d=2027-03-15')
  await expect(page.getByTestId('appointment-card')).toHaveCount(2)

  await dragCard(page, 'Joana Realizada', 128)
  await page.waitForTimeout(800)
  expect(await startsAt(DONE)).toBe('2027-03-15T09:00:00.000Z')
  await expect(page.getByTestId('agenda-notice')).toHaveCount(0)
  // A tela nem tenta mover: sem a trava dela o servidor recusaria e este erro apareceria.
  await expect(page.getByTestId('agenda-move-error')).toHaveCount(0)
  // 1.47 C2: soltar o cartão sobre a grade não abre o Agendar (o clique do soltar é descartado).
  await expect(page.locator('input[name="client_request_id"]')).toHaveCount(0)

  // Controle: o Agendado, no mesmo dia, move duas horas para baixo.
  await dragCard(page, 'Marta Agendada', 128)
  await expect(page.getByTestId('agenda-notice')).toHaveText(ptPT.agenda.move.moved)
  expect(await startsAt(OPEN)).toBe('2027-03-15T13:00:00.000Z')
})

test('em 440 px o cartão Realizado também não se move', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 440, height: 1400 })
  await page.goto('/agenda?v=day&d=2027-03-15')
  await expect(page.getByTestId('appointment-card').first()).toBeVisible()
  await dragCard(page, 'Joana Realizada', 128)
  await page.waitForTimeout(800)
  expect(await startsAt(DONE)).toBe('2027-03-15T09:00:00.000Z')
})
