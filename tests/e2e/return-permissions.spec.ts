// Permissões da fila de retorno (tarefa 1.13-a) contra o Supabase LOCAL (ver login.spec.ts).
// Clínica e pessoas próprias, apagadas no fim: quem só vê a fila não escreve, quem não tem
// patients.view recebe 404 e não vê o item no menu, e "só os meus" vê a própria fila e as
// próprias contagens.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const m = ptPT.patients.return
const ORG = '19f13100-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19f13100-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-retorno-permissoes',
  orgName: 'Clínica E2E Permissões do Retorno',
  email: 'retorno-permissoes-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
}
const VIEWER = {
  userId: '19f13100-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'retorno-permissoes-ve.e2e@teste.local',
  password: PASSWORD,
  role: 'Só vê' as const,
  fullName: 'Sofia Só Vê',
}
const SOLO = {
  userId: '19f13100-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'retorno-permissoes-so-os-meus.e2e@teste.local',
  password: PASSWORD,
  role: 'Só os meus' as const,
  fullName: 'Dra. Marta',
  collaboratorType: 'health_professional' as const,
}
const NO_VIEW = {
  userId: '19f13100-0000-4000-8000-000000000004',
  orgId: ORG,
  email: 'retorno-permissoes-sem-pacientes.e2e@teste.local',
  password: PASSWORD,
  role: 'Sem pacientes' as const,
  fullName: 'Nuno Sem Pacientes',
}
// Atende a Ana: o banco só aceita profissional de saúde ativo como profissional do atendimento.
const PROF = {
  userId: '19f13100-0000-4000-8000-000000000005',
  orgId: ORG,
  email: 'retorno-permissoes-prof.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19f13100-0000-4000-8000-0000000000e1'
const ANA = '19f13100-0000-4000-8000-0000000000f1'
const BRUNO = '19f13100-0000-4000-8000-0000000000f2'

const countLabel = (count: number) => (count === 1 ? '1 paciente' : `${count} pacientes`)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

async function cleanup() {
  await db('delete from auth.users where id = any ($1::uuid[])', [
    [VIEWER.userId, SOLO.userId, NO_VIEW.userId, PROF.userId],
  ])
  await removeTempMember(ADMIN)
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await db(
    `insert into public.roles (id, organization_id, name) values
       ('19f13100-0000-4000-8000-0000000000c1', $1, 'Só vê'),
       ('19f13100-0000-4000-8000-0000000000c2', $1, 'Só os meus'),
       ('19f13100-0000-4000-8000-0000000000c3', $1, 'Sem pacientes')`,
    [ORG],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
       ('19f13100-0000-4000-8000-0000000000c1', $1, 'patients.view', 'team'),
       ('19f13100-0000-4000-8000-0000000000c2', $1, 'patients.view', 'own'),
       ('19f13100-0000-4000-8000-0000000000c2', $1, 'patients.edit', null),
       ('19f13100-0000-4000-8000-0000000000c3', $1, 'agenda.view', 'team')`,
    [ORG],
  )
  await addTempPerson(VIEWER)
  await addTempPerson(SOLO)
  await addTempPerson(NO_VIEW)
  await addTempPerson(PROF)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents)
     values ($1, $2, 'Fisioterapia', 30, true, 5000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name) values
       ($2, $1, 'Ana Retorno'),
       ($3, $1, 'Bruno Sumido')`,
    [ORG, ANA, BRUNO],
  )
  // Ana é de outro profissional da equipe; Bruno é do profissional "só os meus".
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status)
     values
       ($1, $2, $4, $5, now() - interval '70 days', 30, 'courtesy', 'done'),
       ($1, $3, $4, $6, now() - interval '75 days', 30, 'courtesy', 'done')`,
      [ORG, ANA, BRUNO, SERVICE, PROF.userId, SOLO.userId],
    ),
  )
})

test.afterAll(cleanup)

const rows = (page: Page) => page.getByTestId('return-row')
const row = (page: Page, name: string) => rows(page).filter({ hasText: name })
const chips = (page: Page) => page.getByRole('group', { name: m.chips.label })

async function openPanel(page: Page, name: string) {
  await row(page, name)
    .getByRole('button', { name: m.openDetails.replace('{name}', name) })
    .click()
  await expect(page.getByTestId('return-panel')).toBeVisible()
}

test('quem só vê a fila não vê botões de registrar nem de marcar o retorno', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, VIEWER.email)
  await page.goto('/pacientes/retorno')

  await expect(rows(page)).toHaveCount(2)
  await openPanel(page, 'Ana Retorno')

  const panel = page.getByTestId('return-panel')
  // Registrar contato e marcar a próxima data são de patients.edit.
  await expect(panel.getByTestId('return-register')).toHaveCount(0)
  await expect(panel.getByTestId('return-mark-next')).toHaveCount(0)
  await expect(panel.getByText(m.panel.registerTitle)).toHaveCount(0)
  await expect(panel.getByText(m.panel.nextTitle, { exact: true }).first()).toBeVisible()

  // No menu da linha também não aparece a escrita.
  await row(page, 'Ana Retorno').getByTestId('return-row-menu').click()
  await expect(page.getByRole('menuitem', { name: m.menu.register })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: m.menu.markNext })).toHaveCount(0)
})

test('sem patients.view a fila responde 404 e o item some do menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, NO_VIEW.email)

  await expect(page.getByTestId('nav-patients')).toHaveCount(0)
  const response = await page.goto('/pacientes/retorno')
  expect(response?.status()).toBe(404)
  expect((await page.goto('/pacientes'))?.status()).toBe(404)
})

test('"só os meus": a fila e as contagens só mostram os próprios pacientes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, SOLO.email)
  await page.goto('/pacientes/retorno')

  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Bruno Sumido')).toBeVisible()
  await expect(page.getByText('Ana Retorno')).toHaveCount(0)
  // As contagens dos chips também são do alcance dele.
  await expect(chip(page, m.chips.queue)).toContainText(countLabel(1))
  await expect(chip(page, m.chips['60_90'])).toContainText(countLabel(1))

  await openPanel(page, 'Bruno Sumido')
  // Tem patients.edit no perfil, então escreve no próprio paciente.
  await expect(page.getByTestId('return-panel').getByTestId('return-register')).toBeVisible()
})

const chip = (page: Page, label: string) => chips(page).getByRole('link').filter({ hasText: label })
