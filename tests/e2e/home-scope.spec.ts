// 1.22b: o Início abre na agenda da clínica para quem vê a equipe (sem botão Meus/Equipe); quem tem
// "só os meus" vê só os próprios; o cartão "O seu dia" tem a altura do conteúdo. Só roda no CI.
// Clínica própria; atendimentos de hoje (fuso da clínica) por SQL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1a22b000-0000-4000-8000-00000000000a'
const OWN_ROLE = 'Só os meus (Início)'
const ADMIN = {
  userId: '1a22b000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-home-scope',
  orgName: 'Clínica E2E Início da equipe',
  email: 'home-scope-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Início',
}
const PAULO = {
  userId: '1a22b000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'home-scope-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: OWN_ROLE,
  fullName: 'Dr. Paulo Início',
  collaboratorType: 'health_professional' as const,
}
const ANA = {
  userId: '1a22b000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'home-scope-ana.e2e@teste.local',
  password: DEV_PASSWORD,
  role: OWN_ROLE,
  fullName: 'Dra. Ana Início',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '1a22b000-0000-4000-8000-0000000000e1'
const PATIENT_PAULO = '1a22b000-0000-4000-8000-0000000000f1'
const PATIENT_ANA = '1a22b000-0000-4000-8000-0000000000f2'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any($1::uuid[])', [[PAULO.userId, ANA.userId]])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select r.id, $1, 'agenda.view', 'own' from r`,
    [ORG, OWN_ROLE],
  )
  await addTempPerson(PAULO)
  await addTempPerson(ANA)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Osteopatia Início', 60, true, 6000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164) values
       ($1, $3, 'Joana do Paulo Teste', '+351912221001'),
       ($2, $3, 'Marta da Ana Teste', '+351912221002')`,
    [PATIENT_PAULO, PATIENT_ANA, ORG],
  )
  // Hoje às 12:00 e às 15:00 (hora da clínica), um de cada profissional.
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status) values
       ($1, $2, $3, $4, ((now() at time zone 'Europe/Lisbon')::date + time '12:00')
          at time zone 'Europe/Lisbon', 60, 'single', 6000, 'scheduled'),
       ($1, $5, $3, $6, ((now() at time zone 'Europe/Lisbon')::date + time '15:00')
          at time zone 'Europe/Lisbon', 60, 'single', 6000, 'scheduled')`,
      [ORG, PATIENT_PAULO, SERVICE, PAULO.userId, PATIENT_ANA, ANA.userId],
    ),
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

test('quem vê a equipe abre na agenda da clínica, sem Meus/Equipe, com o nome do profissional', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/')
  const myDay = page.getByTestId('my-day')
  await expect(myDay).toContainText('Joana do Paulo Teste')
  await expect(myDay).toContainText('Marta da Ana Teste')
  await expect(myDay).toContainText(PAULO.fullName)
  await expect(myDay.getByRole('link', { name: 'Meus' })).toHaveCount(0)
  await expect(myDay.getByRole('link', { name: 'Equipa' })).toHaveCount(0)
})

test('quem tem só os meus vê só os próprios atendimentos, sem botão', async ({ page }) => {
  await login(page, PAULO.email)
  await page.goto('/')
  const myDay = page.getByTestId('my-day')
  await expect(myDay).toContainText('Joana do Paulo Teste')
  await expect(myDay).not.toContainText('Marta da Ana Teste')
  await expect(myDay.getByRole('link', { name: 'Meus' })).toHaveCount(0)
  await expect(myDay.getByRole('link', { name: 'Equipa' })).toHaveCount(0)
})

test('em computador, o cartão "O seu dia" tem a altura do conteúdo, não a da coluna ao lado', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.setViewportSize({ width: 1280, height: 1400 })
  await page.goto('/')
  const myDay = page.getByTestId('my-day')
  await expect(myDay).toContainText(ptPT.home.myDay.title)
  const side = myDay.locator('xpath=following-sibling::*[1]')
  const mine = (await myDay.boundingBox())!.height
  const other = (await side.boundingBox())!.height
  // A coluna da direita (Pendências, Aniversários, Financeiro) é mais alta que o cartão com 2 itens.
  expect(other).toBeGreaterThan(mine)
  // Sem `items-start` o cartão estica até a altura da coluna.
  expect(mine).toBeLessThan(other - 8)
})
