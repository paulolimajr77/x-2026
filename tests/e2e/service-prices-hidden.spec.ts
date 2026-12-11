// 1.43: preços de serviço só para quem vê valores, contra o Supabase LOCAL (ver login.spec.ts).
// Clínica própria; dados por SQL. Casos: (1) Serviços sem preço para quem só vê o cadastro;
// (2) Perfis: "Registar vendas" exige "Ver totais das vendas"; (3) o Profissional de fábrica não
// vende no Agendar, mas continua agendando um avulso (o banco põe o preço de tabela).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const PASSWORD = 'senha-dev-local-123'
const ORG = '1a43a000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a43a000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-precos-ocultos',
  orgName: 'Clínica E2E Preços ocultos',
  email: 'precos-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const CATALOG_ROLE = 'Só catálogo'
const VALUES_ROLE = 'Catálogo com valores'
const CATALOG = {
  userId: '1a43a000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'precos-catalogo.e2e@teste.local',
  password: PASSWORD,
  role: CATALOG_ROLE,
  fullName: 'Rita Catálogo',
}
const WITH_VALUES = {
  ...CATALOG,
  userId: '1a43a000-0000-4000-8000-000000000003',
  email: 'precos-valores.e2e@teste.local',
  role: VALUES_ROLE,
  fullName: 'Vera Valores',
}
const PAULO = {
  userId: '1a43a000-0000-4000-8000-000000000004',
  orgId: ORG,
  email: 'precos-paulo.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const FISIO = '1a43a000-0000-4000-8000-0000000000e1'
const PILATES = '1a43a000-0000-4000-8000-0000000000e2'
const AVULSA = '1a43a000-0000-4000-8000-0000000000e3'
const PATIENT = '1a43a000-0000-4000-8000-0000000000f1'
const DAY = '2027-05-18'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [
    [CATALOG.userId, WITH_VALUES.userId, PAULO.userId],
  ])
}

async function roleWith(name: string, keys: string[]) {
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select r.id, $1, k, case when c.has_scope then 'team' end
       from r, unnest($3::text[]) k join public.permission_catalog c on c.key = k`,
    [ORG, name, keys],
  )
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await roleWith(CATALOG_ROLE, ['clinic_settings.services_view'])
  await roleWith(VALUES_ROLE, ['clinic_settings.services_view', 'finance.view'])
  await addTempPerson(CATALOG)
  await addTempPerson(WITH_VALUES)
  await addTempPerson(PAULO)
  // Serviço com avulso, pack e plano: nenhum desses valores pode aparecer a quem não vê valores.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, sells_plan, single_price_cents, plan_sessions_per_week)
     values ($1, $2, 'Fisioterapia Oculta', 60, true, true, true, 15000, 2)`,
    [FISIO, ORG],
  )
  await addPack(ORG, FISIO, 5, 65000)
  await db(
    `insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
     values ($1, $2, 1, 48000)`,
    [ORG, FISIO],
  )
  // Só pacote (sem avulso) e só avulso: para o Agendar do Profissional.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $3, 'Pilates 6', 60, false, true, null),
            ($2, $3, 'Consulta avulsa', 30, true, false, 8000)`,
    [PILATES, AVULSA, ORG],
  )
  await addPack(ORG, PILATES, 6, 50000)
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, created_by)
     values ($1, $2, 'Rui Sem Pacote', '+351912431001', $3)`,
    [PATIENT, ORG, PAULO.userId], // "só os meus": o Profissional só vê quem ele cadastrou
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

test('Serviços: quem só vê o cadastro não vê preço nenhum; quem vê valores vê todos', async ({
  page,
}) => {
  await login(page, CATALOG.email)
  await page.goto('/configuracoes/servicos')
  const row = page.getByTestId('service-row-Fisioterapia Oculta')
  await expect(row).toContainText('60 min')
  await expect(row).not.toContainText('€')
  await expect(row).not.toContainText(/\d,\d{2}/)
  // Sem services_edit: nada abre o editor (que mostraria os campos de preço).
  await row.click()
  await expect(page.getByTestId('service-dialog')).toHaveCount(0)
  await page.context().clearCookies()

  await login(page, WITH_VALUES.email)
  await page.goto('/configuracoes/servicos')
  const full = page.getByTestId('service-row-Fisioterapia Oculta')
  await expect(full).toContainText(/150,00\s€/)
  await expect(full).toContainText(/5 sessões · 650,00\s€/)
  await expect(full).toContainText(/480,00\s€/)
})

const T = ptPT.roles
const P = ptPT.permissions

test('Perfis: "Registar vendas" só liga com "Ver totais das vendas"; desligar os totais desliga as vendas', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/perfis/novo')
  await page.getByLabel(T.fields.name, { exact: true }).fill('Vendedor')
  const area = page.getByTestId('role-area-sales')
  const trigger = area.locator('[data-slot="accordion-trigger"]')
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  const row = (key: string) => page.getByTestId(`perm-${key}`)
  const sw = (key: string) => row(key).getByRole('switch')

  await sw('sales.view').click()
  // Só "Ver vendas" não basta: falta "Ver totais das vendas".
  await expect(sw('sales.create')).toBeDisabled()
  await expect(row('sales.create')).toContainText(
    T.lock.dependency.replace('{names}', P.sales.finance_view),
  )
  await sw('sales.finance_view').click()
  await expect(sw('sales.create')).toBeEnabled()
  await sw('sales.create').click()
  await expect(sw('sales.create')).toBeChecked()
  // Quem depende de "Registar vendas" também segue a cadeia.
  await expect(sw('sales.first_paid')).toBeEnabled()

  // Desligar os totais leva junto "Registar vendas" (e a 1.ª prestação paga).
  await sw('sales.finance_view').click()
  await expect(sw('sales.create')).not.toBeChecked()
  await expect(sw('sales.first_paid')).not.toBeChecked()
})

test('Profissional de fábrica não vende no Agendar, mas agenda um avulso pelo preço de tabela', async ({
  page,
  browser,
}) => {
  const s = ptPT.agenda.schedule
  const sellLabel = s.charge.sellPackage
  const panel = (p: Page) => p.getByTestId('side-panel')
  const pick = async (p: Page) => {
    await p.getByRole('button', { name: s.button, exact: true }).click()
    await panel(p).getByPlaceholder(ptPT.patients.picker.placeholder).fill('Rui')
    await panel(p)
      .getByRole('button', { name: /Rui Sem Pacote/ })
      .click()
  }

  // Contraste: a Administradora (vê valores e registra vendas) vê "Vender pacote ou plano".
  const admin = await (await browser.newContext()).newPage()
  await login(admin, ADMIN.email)
  await admin.goto(`/agenda?v=day&d=${DAY}`)
  await pick(admin)
  await panel(admin).getByLabel(s.service, { exact: true }).selectOption({ label: 'Pilates 6' })
  await expect(admin.getByTestId('charge-no-package')).toBeVisible()
  await expect(admin.getByRole('button', { name: sellLabel, exact: true })).toBeVisible()
  await admin.context().close()

  await login(page, PAULO.email)
  // O Profissional só enxerga "os seus": como no schedule.spec, chega pela ficha do paciente.
  await page.goto('/pacientes')
  await page.getByRole('link', { name: 'Rui Sem Pacote', exact: true }).click()
  await page.getByRole('button', { name: 'Marcar', exact: true }).click()
  const p = panel(page)
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Pilates 6' })
  await expect(page.getByTestId('charge-no-package')).toBeVisible()
  await expect(page.getByRole('button', { name: sellLabel, exact: true })).toHaveCount(0)

  // Avulso: o preço não aparece, mas o atendimento é criado com o de tabela (80,00 €).
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Consulta avulsa' })
  await p.getByRole('radio', { name: s.charge.single }).click()
  await expect(p.getByTestId('schedule-price')).toHaveCount(0)
  await p.getByLabel(s.when.date, { exact: true }).fill(DAY)
  await p.getByLabel(s.when.start, { exact: true }).fill('09:00')
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden({ timeout: 20_000 })
  const rows = await db<{ price_cents: string; charge_kind: string }>(
    `select price_cents, charge_kind from public.appointments
      where organization_id = $1 and service_id = $2`,
    [ORG, AVULSA],
  )
  expect(rows).toEqual([{ price_cents: '8000', charge_kind: 'single' }])
})
