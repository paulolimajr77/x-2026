// 1.26b: toda troca de situação pede janela de confirmação, e o painel do atendimento diz quem
// executou. Clínica própria, Supabase LOCAL. Reativar categoria, canal e convênio está em
// confirmacao-cadastros; devolver feriado, ligar forma de pagamento e reenviar convite, nos specs
// de cada tela.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, confirmModal, dismiss, expectConfirm } from './helpers/confirm'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

// Servidor de desenvolvimento frio compila cada tela na primeira visita.
test.describe.configure({ mode: 'serial', timeout: 90_000 })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '126b0000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '126b0000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-situacoes',
  orgName: 'Clínica E2E Situações',
  email: 'situacoes.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '126b0000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'situacoes-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '126b0000-0000-4000-8000-0000000000e1'
const MARIA = '126b0000-0000-4000-8000-0000000000f1'
const APPT = '126b0000-0000-4000-8000-0000000000d1'
const c = ptPT.confirmations
const a = ptPT.agenda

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
       single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, 15000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, status)
     values ($1, $2, 'Maria Situação', 'active')`,
    [MARIA, ORG],
  )
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind)
     values ($1, $2, $3, $4, $5, '2027-03-15T10:00:00Z', 60, 'courtesy')`,
    [APPT, ORG, MARIA, SERVICE, PAULO.userId],
  )
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 20_000 })
}

const statusOf = async () =>
  (await db<{ status: string }>('select status from public.appointments where id = $1', [APPT]))[0]
    .status

test('situação do atendimento: janela em cada troca e quem executou na tela', async ({ page }) => {
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-15')
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: 'Maria Situação' })
        .getByRole('button')
        .click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const panel = page.getByTestId('appointment-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  // Nasceu Agendado e nunca mudou: sem a linha de autoria.
  await expect(page.getByTestId('appointment-status-author')).toHaveCount(0)

  for (const status of ['done', 'no_show', 'scheduled'] as const) {
    const before = await statusOf()
    const radio = panel.getByRole('radio', { name: a.status[status], exact: true })
    await radio.click()
    await expectConfirm(page, 'Maria Situação')
    await dismiss(page)
    await expect(radio).toBeFocused()
    expect(await statusOf()).toBe(before)
    await radio.click()
    await expectConfirm(page, a.status[status])
    if (status === 'no_show') {
      // Falta pede o motivo (1.27).
      await confirmModal(page).getByRole('radio', { name: 'Esqueceu', exact: true }).click()
      await accept(page, a.reason.save)
    } else await accept(page, c.appointmentStatus.yes)
    await expect(page.getByTestId('appointment-status-author')).toContainText(
      `${a.status[status]} por Ana Gestora em`,
      { timeout: 20_000 },
    )
    expect(await statusOf()).toBe(status)
  }
})

test('paciente inativo: ativar pede confirmação', async ({ page }) => {
  await db(`update public.patients set status = 'inactive' where id = $1`, [MARIA])
  const statusNow = async () =>
    (await db<{ status: string }>('select status from public.patients where id = $1', [MARIA]))[0]
      .status
  await login(page)
  await page.goto(`/pacientes/${MARIA}`)
  const more = page.getByRole('button', { name: ptPT.patients.record.more, exact: true })
  const activate = page.getByTestId('record-action-status')
  await more.click()
  await expect(activate).toContainText(ptPT.patients.record.activate)
  await activate.click()
  await expectConfirm(page, 'Maria Situação')
  await dismiss(page)
  await expect(more).toBeFocused()
  expect(await statusNow()).toBe('inactive')
  await more.click()
  await activate.click()
  await accept(page, c.patientActivate.yes)
  await expect.poll(statusNow).toBe('active')
})

test('serviço inativo: reativar pede confirmação', async ({ page }) => {
  await db(`update public.services set status = 'inactive' where id = $1`, [SERVICE])
  const statusNow = async () =>
    (await db<{ status: string }>('select status from public.services where id = $1', [SERVICE]))[0]
      .status
  await login(page)
  await page.goto('/configuracoes/servicos')
  const dialog = page.getByTestId('service-dialog')
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await page.getByTestId('service-row-Fisioterapia').click({ timeout: 2000 })
    }
    await expect(dialog).toBeVisible({ timeout: 2000 })
  }).toPass()
  const open = async () => {
    await dialog.getByRole('button', { name: ptPT.shell.moreActions }).click()
    await page.getByRole('menuitem', { name: ptPT.services.edit.activate }).click()
  }
  await open()
  await expectConfirm(page, 'Fisioterapia')
  await dismiss(page)
  expect(await statusNow()).toBe('inactive')
  await open()
  await accept(page, c.serviceRestore.yes)
  await expect.poll(statusNow).toBe('active')
})

test('pessoa inativa: reativar pede confirmação', async ({ page }) => {
  await db(
    `update public.memberships set status = 'inactive'
      where organization_id = $1 and user_id = $2`,
    [ORG, PAULO.userId],
  )
  const statusNow = async () =>
    (
      await db<{ status: string }>(
        'select status from public.memberships where organization_id = $1 and user_id = $2',
        [ORG, PAULO.userId],
      )
    )[0].status
  await login(page)
  await page.goto('/configuracoes/equipe')
  const row = page.getByTestId('team-row').filter({ hasText: 'Dr. Paulo' })
  const open = async () => {
    await row.getByTestId('team-menu').click()
    await page.getByTestId('team-reactivate').click()
  }
  await open()
  await expectConfirm(page, 'Dr. Paulo')
  await dismiss(page)
  await expect(row.getByTestId('team-menu')).toBeFocused()
  expect(await statusNow()).toBe('inactive')
  await open()
  await accept(page, c.memberRestore.yes)
  await expect.poll(statusNow).toBe('active')
})

test('feriado sugerido: ligar pede confirmação', async ({ page }) => {
  const count = async () =>
    (
      await db<{ n: string }>(
        'select count(*) as n from public.clinic_holidays where organization_id = $1',
        [ORG],
      )
    )[0].n
  await login(page)
  await page.goto('/configuracoes/horarios?ano=2027')
  const suggestion = page.getByTestId('holidays-suggested').getByRole('button').first()
  const before = await count()
  await suggestion.click()
  await expectConfirm(page, /./)
  await dismiss(page)
  await expect(suggestion).toBeFocused()
  expect(await count()).toBe(before)
  await suggestion.click()
  await accept(page, c.holidayEnable.yes)
  await expect.poll(count).not.toBe(before)
})
