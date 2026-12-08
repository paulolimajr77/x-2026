// Pacientes "só os meus" (1.10b) contra o Supabase LOCAL (ver login.spec.ts). Usa clínica e
// pessoas próprias, apagadas no fim.
import { expect, test, type Browser, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

const PASSWORD = 'senha-dev-local-123'
const ADMIN: TempMember = {
  userId: 'e1950000-0000-4000-8000-000000000001',
  orgId: 'e1950000-0000-4000-8000-00000000000a',
  slug: 'e2e-meus-pacientes',
  orgName: 'Clínica dos Meus Pacientes',
  email: 'admin@teste195.local',
  password: PASSWORD,
  role: 'admin',
}
const professional = (n: string, email: string) => ({
  userId: `e1950000-0000-4000-8000-00000000000${n}`,
  orgId: ADMIN.orgId,
  email,
  password: PASSWORD,
  role: 'Profissional',
})
const PROF_A = professional('2', 'prof.a@teste195.local')
const PROF_B = professional('3', 'prof.b@teste195.local')
const MARIA = 'e1950000-0000-4000-8000-0000000000f1'
const JOAO = 'e1950000-0000-4000-8000-0000000000f2'

test.beforeAll(async () => {
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ADMIN.orgId])
  await addTempPerson(PROF_A)
  await addTempPerson(PROF_B)
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164) values
       ($2, $1, 'Maria Meireles', '+351912195101'), ($3, $1, 'João Junqueira', '+351912195102')`,
    [ADMIN.orgId, MARIA, JOAO],
  )
  const [{ id: service }] = await db<{ id: string }>(
    `insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ($1, 'Fisioterapia', 30, true, 4000) returning id`,
    [ADMIN.orgId],
  )
  await db(
    `insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, charge_kind)
     values ($1, $3, $2, $5, '2027-03-01 09:00+00', 30, 'courtesy'),
            ($1, $4, $2, $6, '2027-03-01 10:00+00', 30, 'courtesy')`,
    [ADMIN.orgId, service, MARIA, JOAO, PROF_A.userId, PROF_B.userId],
  )
})

test.afterAll(async () => {
  await removeTempMember(PROF_A)
  await removeTempMember(PROF_B)
  await removeTempMember(ADMIN)
})

async function asUser(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  return page
}

const list = async (page: Page) => {
  await page.goto('/pacientes')
  // Pela linha da tabela: o cartão do celular repete o nome, escondido no computador.
  await expect(page.getByTestId('patient-row').filter({ hasText: 'Maria Meireles' })).toBeVisible()
}

test('o profissional vê só os pacientes dele; com "Toda a equipe" passa a ver todos', async ({
  browser,
}) => {
  const prof = await asUser(browser, PROF_A.email)
  await list(prof)
  await expect(prof.getByText('João Junqueira')).toHaveCount(0)
  // Procurar pelo nome também não o mostra.
  await prof.goto(`/pacientes?q=${encodeURIComponent('João')}`)
  await expect(prof.getByText('João Junqueira')).toHaveCount(0)
  expect((await prof.goto(`/pacientes/${JOAO}`))?.status()).toBe(404)
  await expect(prof.getByText('João Junqueira')).toHaveCount(0)
  // Na ficha do próprio paciente, com a agenda "só a minha": aviso e sem contagem.
  await prof.goto(`/pacientes/${MARIA}`)
  await expect(prof.getByRole('heading', { name: 'Maria Meireles' })).toBeVisible()
  await expect(prof.getByText(ptPT.patients.record.partial)).toBeVisible()
  await expect(prof.getByTestId('tab-count')).toHaveCount(0)
  await prof.setViewportSize({ width: 375, height: 812 })
  expect(await prof.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await prof.setViewportSize({ width: 1440, height: 900 })
  // Quem exclui sem ver toda a agenda não recebe número nem "desmarcar todas": só a recusa.
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, r.organization_id, k from public.roles r,
       unnest(array['patients.edit', 'patients.archive']) as k
     where r.organization_id = $1 and r.name = 'Profissional'
     on conflict do nothing`,
    [ADMIN.orgId],
  )
  await prof.reload()
  const m = ptPT.patients.record
  await prof.getByRole('button', { name: m.more }).click()
  const archive = prof.getByTestId('record-action-archive')
  await expect(archive).toContainText(m.archive)
  await archive.click()
  const dialog = prof.getByRole('dialog')
  await expect(dialog).toContainText(m.archiveConfirm)
  await expect(dialog.getByRole('button', { name: m.cancelAndArchive })).toHaveCount(0)
  await dialog.getByRole('button', { name: m.archiveYes }).click()
  await expect(prof.getByText(ptPT.patients.errors.patientHasOpenAppointments)).toBeVisible()

  // O administrador muda o perfil para "Toda a equipe".
  const admin = await asUser(browser, ADMIN.email)
  const [{ id: role }] = await db<{ id: string }>(
    `select id from public.roles where organization_id = $1 and name = 'Profissional'`,
    [ADMIN.orgId],
  )
  await admin.goto(`/configuracoes/perfis/${role}`)
  const trigger = admin.getByTestId('role-area-patients').locator('[data-slot="accordion-trigger"]')
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  const row = admin.getByTestId('perm-patients.view')
  await expect(row).toContainText(ptPT.roles.patientsScopeHelp)
  const scope = admin.getByTestId('scope-patients.view')
  await expect(scope.getByRole('radio', { name: ptPT.permissionScopes.own })).toBeChecked()
  await scope.getByRole('radio', { name: ptPT.permissionScopes.team }).click()
  await admin.getByTestId('role-save').click()
  await expect(admin.getByTestId('roles-message')).toHaveText(ptPT.roles.done.saved)

  await list(prof)
  await expect(prof.getByTestId('patient-row').filter({ hasText: 'João Junqueira' })).toBeVisible()
  await prof.context().close()
  await admin.context().close()
})
