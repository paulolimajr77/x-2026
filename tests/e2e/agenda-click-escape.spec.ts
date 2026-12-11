// 1.47 C2: o clique que fecha o painel ou termina um arrasto não pode abrir o Agendar por baixo.
// Clínica própria; segunda-feira, 15/03/2027; dados por SQL; computador (1280 px).
import { expect, test, type Page } from '@playwright/test'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1a47c100-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a47c100-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-click-escape',
  orgName: 'Clínica E2E Clique que escapa',
  email: 'click-escape-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Clique',
}
const PAULO = {
  userId: '1a47c100-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'click-escape-2.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Clique',
  collaboratorType: 'health_professional' as const,
}
async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}
const SERVICE = '1a47c100-0000-4000-8000-0000000000e1'
const PATIENT = '1a47c100-0000-4000-8000-0000000000f1'
const APPT = '1a47c100-0000-4000-8000-0000000000b1'
const DONE = '1a47c100-0000-4000-8000-0000000000b2'

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Osteopatia Clique', 60, true, 6000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
       values ($1, $2, 'Marta Clique Teste', '+351912471101')`,
    [PATIENT, ORG],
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

async function seedAppointment() {
  await db('delete from public.appointments where id = $1', [APPT])
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
       values ($1, $2, $3, $4, $5, '2027-03-15T11:00:00Z', 60, 'single', 6000, 'scheduled')`,
    [APPT, ORG, PATIENT, SERVICE, PAULO.userId],
  )
  await db('delete from public.appointments where id = $1', [DONE])
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
       values ($1, $2, $3, $4, $5, '2027-03-15T14:00:00Z', 60, 'single', 6000, 'done')`,
    [DONE, ORG, PATIENT, SERVICE, PAULO.userId],
  )
}

const startsAt = () =>
  db<{ starts: string }>(
    'select starts_at::text as starts from public.appointments where id = $1 and organization_id = $2',
    [APPT, ORG],
  ).then((rows) => new Date(rows[0].starts).toISOString())

// O formulário do Agendar (só ele tem este campo escondido), sem depender do texto do título.
const scheduleForm = (page: Page) => page.locator('input[name="client_request_id"]')

test.beforeEach(async ({ page }) => {
  await seedAppointment()
  await login(page)
  await page.setViewportSize({ width: 1280, height: 1400 })
  await page.goto('/agenda?v=day&d=2027-03-15')
  await expect(page.getByTestId('appointment-card')).toHaveCount(2)
})

test('fechar o painel clicando no fundo, sobre uma célula livre, não abre o Agendar', async ({
  page,
}) => {
  await page.locator('[data-testid="appointment-card"][data-status="scheduled"]').click()
  await expect(page.getByTestId('side-panel')).toBeVisible()
  // O fundo escuro cobre a grade; o painel fica à direita. Clica numa hora livre à esquerda.
  const box = (await page.getByTestId('agenda-column').boundingBox())!
  await page.mouse.click(box.x + 40, box.y + 64 * 6)
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await page.waitForTimeout(800)
  await expect(scheduleForm(page)).toHaveCount(0)
})

test('soltar um cartão arrastado sobre a grade move e não abre o Agendar', async ({ page }) => {
  const card = page.locator('[data-testid="appointment-card"][data-status="scheduled"]')
  const box = (await card.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 12
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await page.mouse.move(x, y + 128, { steps: 12 })
  await page.mouse.up()
  await expect.poll(startsAt).toBe('2027-03-15T13:00:00.000Z')
  await page.waitForTimeout(800)
  await expect(scheduleForm(page)).toHaveCount(0)
})

test('soltar o cartão Realizado (que não se move) sobre a grade não abre o Agendar', async ({
  page,
}) => {
  const card = page.locator('[data-testid="appointment-card"][data-status="done"]')
  const box = (await card.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 12
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await page.mouse.move(x, y + 128, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(800)
  await expect(scheduleForm(page)).toHaveCount(0)
})

test('controle: clicar numa hora livre da grade continua abrindo o Agendar', async ({ page }) => {
  const box = (await page.getByTestId('agenda-column').boundingBox())!
  await page.mouse.click(box.x + 40, box.y + 64 * 6)
  await expect(scheduleForm(page)).toHaveCount(1)
})

test('no computador (mouse) a dica de arrastar com o dedo não aparece', async ({ page }) => {
  await expect(page.getByTestId('agenda-touch-hint')).toBeHidden()
})
