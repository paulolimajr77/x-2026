// Número da sessão do pacote (tarefa 1.14b), contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Clínica própria: paciente, serviço, venda e atendimentos criados por SQL. Junho de 2027, dias
// fixos: dois atendimentos válidos e um desmarcado, de uma venda de 5 sessões.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '19e17000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e17000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-sessoes',
  orgName: 'Clínica E2E Sessões',
  email: 'sessoes-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e17000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'sessoes-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19e17000-0000-4000-8000-0000000000e1'
const PATIENT = '19e17000-0000-4000-8000-0000000000f1'
const SALE = '19e17000-0000-4000-8000-0000000000c1'
const FIRST = '19e17000-0000-4000-8000-000000000011'
const SECOND = '19e17000-0000-4000-8000-000000000012'
const CANCELLED = '19e17000-0000-4000-8000-000000000013'

const packageAt = (number: number, total: number) =>
  ptPT.agenda.charge.packageSession
    .replace('{number}', String(number))
    .replace('{total}', String(total))

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, true, 15000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Sessões Teste', '+351912171001')`,
    [PATIENT, ORG],
  )
  // Pacote de 5 da Maria.
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, PATIENT, SERVICE, await addPack(ORG, SERVICE, 5, 65000)],
  )
  // Um por dia: o desmarcado não conta nem recebe número.
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind, sale_id)
     values ($1, $4, $5, $6, $7, '2027-06-07T09:00:00Z', 60, 'scheduled', 'package', $8),
            ($2, $4, $5, $6, $7, '2027-06-08T09:00:00Z', 60, 'scheduled', 'package', $8),
            ($3, $4, $5, $6, $7, '2027-06-09T09:00:00Z', 60, 'cancelled', 'package', $8)`,
    [FIRST, SECOND, CANCELLED, ORG, PATIENT, SERVICE, PAULO.userId, SALE],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const cardOf = (page: Page, id: string) => page.locator(`[data-appointment-id="${id}"]`)

/** O cartão vem pronto do servidor: repete o clique até o painel responder. */
async function openAppointment(page: Page, id: string) {
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await cardOf(page, id).getByRole('button').click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  await expect(page.getByTestId('appointment-panel')).toBeVisible({ timeout: 15_000 })
}

test('a semana mostra 1 de 5 e 2 de 5; o desmarcado só "Pacote"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=week&d=2027-06-09')

  await expect(cardOf(page, FIRST)).toContainText(packageAt(1, 5))
  await expect(cardOf(page, SECOND)).toContainText(packageAt(2, 5))
  await expect(cardOf(page, CANCELLED)).toContainText(ptPT.agenda.charge.package)
  await expect(cardOf(page, CANCELLED)).not.toContainText('de 5')
})

test('o painel do atendimento mostra o mesmo número', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)

  await page.goto('/agenda?v=day&d=2027-06-08')
  await openAppointment(page, SECOND)
  await expect(page.getByTestId('appointment-charge')).toContainText(packageAt(2, 5))

  await page.goto('/agenda?v=day&d=2027-06-09')
  await openAppointment(page, CANCELLED)
  await expect(page.getByTestId('appointment-charge')).toContainText(ptPT.agenda.charge.package)
  await expect(page.getByTestId('appointment-charge')).not.toContainText('de 5')
})
