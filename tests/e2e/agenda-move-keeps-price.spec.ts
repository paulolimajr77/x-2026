// 1.41-1: arrastar um atendimento avulso para outro profissional NÃO mexe no preço alterado, na
// justificativa nem em quem e quando mudou o preço (a regra do preço por profissional saiu na 1.33).
// Só roda no CI. Clínica própria; segunda-feira, 15/03/2027 (Lisboa ainda em UTC); dados por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1a41a000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a41a000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-move-preco',
  orgName: 'Clínica E2E Arrastar e preço',
  email: 'move-preco-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Arrastar',
}
const person = (n: number, name: string) => ({
  userId: `1a41a000-0000-4000-8000-00000000000${n}`,
  orgId: ORG,
  email: `move-preco-${n}.e2e@teste.local`,
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: name,
  collaboratorType: 'health_professional' as const,
})
const PAULO = person(2, 'Dr. Paulo Arrastar')
const RITA = person(3, 'Dra. Rita Arrastar')
const SERVICE = '1a41a000-0000-4000-8000-0000000000e1'
const PATIENT = '1a41a000-0000-4000-8000-0000000000f1'
const APPT = '1a41a000-0000-4000-8000-0000000000b1'
const NOTE = 'Paciente da casa, acordo com a clínica'
// Preço alterado de 80,00 (tabela) para 60,00 por "alguém" em 01/02/2027.
const CHANGED_AT = '2027-02-01T10:00:00.000Z'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PAULO.userId, RITA.userId]])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await addTempPerson(RITA)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Osteopatia Arrastar', 60, true, 8000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Joana Arrastar Teste', '+351912411001')`,
    [PATIENT, ORG],
  )
  // Como postgres o gatilho de preço guarda o que vier: avulso de 60 € com justificativa.
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, price_note,
       price_changed_by, price_changed_at)
     values ($1, $2, $3, $4, $5, '2027-03-15T09:00:00Z', 60, 'single', 6000, $6, $7, $8)`,
    [APPT, ORG, PATIENT, SERVICE, PAULO.userId, NOTE, ADMIN.userId, CHANGED_AT],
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

const stored = () =>
  db<{
    professional: string
    price_cents: string
    price_note: string | null
    changed_by: string | null
    changed_at: string | null
  }>(
    `select professional_user_id as professional, price_cents, price_note,
            price_changed_by as changed_by, price_changed_at::text as changed_at
       from public.appointments where id = $1 and organization_id = $2`,
    [APPT, ORG],
  ).then((rows) => rows[0])

/** Arrasta o cartão `dx`, `dy` pixels com o mouse (mesmo gesto de agenda-blocks-dnd.spec.ts). */
async function dragCard(page: Page, dx: number, dy: number) {
  const card = page.getByTestId('appointment-card').filter({ hasText: 'Joana Arrastar' })
  const box = (await card.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 12
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await page.mouse.move(x + dx, y + dy, { steps: 12 })
  await page.mouse.up()
}

test('arrastar para outro profissional: o preço de 60 €, a justificativa e quem mudou ficam', async ({
  page,
}) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 1400 })
  await page.goto('/agenda?v=day&d=2027-03-15')
  const paulo = page.locator(`[data-column="${PAULO.userId}"]`)
  const rita = page.locator(`[data-column="${RITA.userId}"]`)
  await expect(paulo.getByTestId('appointment-card')).toHaveCount(1)
  const from = (await paulo.boundingBox())!
  const to = (await rita.boundingBox())!

  await dragCard(page, to.x - from.x, 0)
  await expect(page.getByTestId('agenda-notice')).toHaveText(ptPT.agenda.move.moved)
  await expect(rita.getByTestId('appointment-card')).toHaveCount(1)

  const row = await stored()
  expect(row.professional).toBe(RITA.userId)
  expect(Number(row.price_cents)).toBe(6000)
  expect(row.price_note).toBe(NOTE)
  expect(row.changed_by).toBe(ADMIN.userId)
  expect(new Date(row.changed_at!).toISOString()).toBe(CHANGED_AT)
})

test('arrastar só o horário também deixa o preço como estava', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 1400 })
  await page.goto('/agenda?v=day&d=2027-03-15')
  await expect(page.getByTestId('appointment-card')).toHaveCount(1)
  // 64 px por hora: duas horas para baixo.
  await dragCard(page, 0, 128)
  await expect(page.getByTestId('agenda-notice')).toHaveText(ptPT.agenda.move.moved)

  const row = await stored()
  expect(Number(row.price_cents)).toBe(6000)
  expect(row.price_note).toBe(NOTE)
  expect(row.changed_by).toBe(ADMIN.userId)
  expect(new Date(row.changed_at!).toISOString()).toBe(CHANGED_AT)
})
