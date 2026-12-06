// 1.11-fix: paciente excluído (arquivado) some da agenda quando o atendimento está desmarcado;
// realizado e falta continuam; página "não encontrado" própria. Clínica própria, Supabase LOCAL.
import { expect, test, type Page } from '@playwright/test'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '19e11f00-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e11f00-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-excluido-agenda',
  orgName: 'Clínica E2E Excluído',
  email: 'excluido-agenda.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e11f00-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'excluido-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19e11f00-0000-4000-8000-0000000000e1'
const EXCLUIDO = '19e11f00-0000-4000-8000-000000000101'
const ATIVO = '19e11f00-0000-4000-8000-000000000102'

async function appointment(patientId: string, startsAt: string, status: string) {
  await db(
    `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind, price_cents)
     values ($1, $2, $3, $4, $5, 60, $6, 'single', 5000)`,
    [ORG, patientId, SERVICE, PAULO.userId, startsAt, status],
  )
}

test.beforeAll(async () => {
  await removeTempMember(ADMIN)
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, 5000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, archived_at)
     values ($1, $3, 'Paciente Excluído E2E', now()), ($2, $3, 'Paciente Ativo E2E', null)`,
    [EXCLUIDO, ATIVO, ORG],
  )
  // Março de 2027 em Lisboa: horário de inverno.
  await appointment(EXCLUIDO, '2027-03-10T09:00:00Z', 'cancelled')
  await appointment(EXCLUIDO, '2027-03-10T10:00:00Z', 'done')
  await appointment(EXCLUIDO, '2027-03-10T11:00:00Z', 'no_show')
  await appointment(ATIVO, '2027-03-10T12:00:00Z', 'cancelled')
})
test.afterAll(async () => {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
})

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

test('na agenda, o desmarcado do paciente excluído some; realizado, falta e o desmarcado de quem está ativo ficam', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/agenda?v=week&d=2027-03-10')
  const cards = page.getByTestId('appointment-card')
  await expect(cards.filter({ hasText: 'Paciente Ativo E2E' })).toHaveCount(1)
  await expect(cards.filter({ hasText: 'Paciente Excluído E2E' })).toHaveCount(2)
  await expect(cards).toHaveCount(3)
})

test('endereço que não existe mostra a página própria, em português', async ({ page }) => {
  await login(page)
  const response = await page.goto('/pacientes/00000000-0000-4000-8000-000000000000')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Voltar ao início' })).toBeVisible()
  await expect(page.getByText('This page could not be found')).toHaveCount(0)
})
