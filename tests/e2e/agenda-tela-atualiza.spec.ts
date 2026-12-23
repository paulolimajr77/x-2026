// 1.47 C3: a tela se atualiza sozinha depois de gravar (sem recarregar a página).
// Painel da marcação aberto pela ficha do paciente: a linha da lista e o selo do painel mudam
// na hora. Clínica própria (pt-PT); dados por SQL; 15 e 16/03/2027.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, confirmModal } from './helpers/confirm'
import { addPack } from './helpers/pack'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1a47c300-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a47c300-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-tela-atualiza',
  orgName: 'Clínica E2E Tela atualiza',
  email: 'tela-atualiza-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Atualiza',
}
const PAULO = {
  userId: '1a47c300-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'tela-atualiza-2.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Atualiza',
  collaboratorType: 'health_professional' as const,
}
async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}
const SERVICE = '1a47c300-0000-4000-8000-0000000000e1'
const PATIENT = '1a47c300-0000-4000-8000-0000000000f1'
const OPEN = '1a47c300-0000-4000-8000-0000000000b1'
const MISSED = '1a47c300-0000-4000-8000-0000000000b2'
const CANCEL = '1a47c300-0000-4000-8000-0000000000b3'
const PACK_SERVICE = '1a47c300-0000-4000-8000-0000000000e3'
const PACK_SALE = '1a47c300-0000-4000-8000-0000000000c1'
const PACK_PAT = '1a47c300-0000-4000-8000-0000000000f9'
const GROUP_SERVICE = '1a47c300-0000-4000-8000-0000000000e2'
const ROOM = '1a47c300-0000-4000-8000-0000000000d1'
const STUDENTS = ['Rita Turma Atualiza', 'Lara Turma Atualiza']
const studentId = (n: number) => `1a47c300-0000-4000-8000-0000000000f${n + 2}`
const groupAppt = (n: number) => `1a47c300-0000-4000-8000-0000000000a${n}`

const a = ptPT.agenda
const r = ptPT.agenda.reason

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Osteopatia Atualiza', 60, true, 6000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
       values ($1, $2, 'Marta Atualiza Teste', '+351912471301')`,
    [PATIENT, ORG],
  )
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
       values ($1, $2, $3, $4, $5, '2027-03-15T11:00:00Z', 60, 'single', 6000, 'scheduled')`,
    [OPEN, ORG, PATIENT, SERVICE, PAULO.userId],
  )
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind, status_reason_id)
     select $1, $2, $3, $4, $5, '2027-03-16T11:00:00Z', 60, 'no_show', 'courtesy', sr.id
       from public.appointment_status_reasons sr
      where sr.organization_id = $2 and sr.label = 'Esqueceu'`,
    [MISSED, ORG, PATIENT, SERVICE, PAULO.userId],
  )
})
test.beforeAll(async () => {
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisio Pacote Atualiza', 60, true, true, 15000)`,
    [PACK_SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
       values ($1, $2, 'Pedro Pacote Atualiza', '+351912471302')`,
    [PACK_PAT, ORG],
  )
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'upfront', gen_random_uuid(), $5)`,
    [PACK_SALE, ORG, PACK_PAT, PACK_SERVICE, await addPack(ORG, PACK_SERVICE, 5, 65000)],
  )
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
       values ($1, $2, $3, $4, $5, '2027-03-18T11:00:00Z', 60, 'single', 6000, 'scheduled')`,
    [CANCEL, ORG, PATIENT, SERVICE, PAULO.userId],
  )
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents, is_group_class) values ($1, $2, 'Pilates Atualiza', 60, true, 3000, true)`,
    [GROUP_SERVICE, ORG],
  )
  await db(
    `insert into public.rooms (id, organization_id, name, capacity) values ($1, $2, 'Sala Atualiza', 3)`,
    [ROOM, ORG],
  )
  for (const [i, name] of STUDENTS.entries()) {
    await db(
      `insert into public.patients (id, organization_id, full_name, status)
       values ($1, $2, $3, 'active')`,
      [studentId(i), ORG, name],
    )
    await db(
      `insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
         professional_user_id, starts_at, duration_min, charge_kind, price_cents)
       values ($1, $2, $3, $4, $5, $6, '2027-03-17T09:00:00Z', 60, 'single', 3000)`,
      [groupAppt(i), ORG, studentId(i), GROUP_SERVICE, ROOM, PAULO.userId],
    )
  }
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

/** Abre a ficha e, nela, o painel da marcação do dia indicado ("15/03" ou "16/03"). */
async function openFromRecord(page: Page, day: string) {
  await page.goto(`/pacientes/${PATIENT}`)
  const row = page.getByTestId('record-row').filter({ hasText: day })
  await expect(row).toBeVisible({ timeout: 30_000 })
  await row.click()
  const panel = page.getByTestId('appointment-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  return { row, panel }
}

test.beforeEach(async ({ page }) => {
  await login(page)
})

test('ficha: marcar Falta no painel atualiza a linha da lista sem recarregar', async ({ page }) => {
  const { row, panel } = await openFromRecord(page, '15/03')
  await panel.getByRole('radio', { name: a.status.no_show, exact: true }).click()
  const dialog = confirmModal(page)
  await dialog.getByRole('radio', { name: 'Esqueceu', exact: true }).click()
  await accept(page, r.save)
  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.no_show, {
    timeout: 20_000,
  })
  await expect(row).toContainText(a.status.no_show, { timeout: 10_000 })
  await expect(row).toContainText('Esqueceu')
})

test('ficha: trocar o motivo no painel atualiza o motivo na linha sem recarregar', async ({
  page,
}) => {
  const { row, panel } = await openFromRecord(page, '16/03')
  await expect(row).toContainText('Esqueceu')
  await panel.getByRole('button', { name: 'Trocar motivo', exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: 'Problema de saúde', exact: true }).click()
  await accept(page, 'Trocar motivo')
  await expect(page.getByTestId('appointment-status-reason')).toContainText('Problema de saúde', {
    timeout: 20_000,
  })
  await expect(row).toContainText('Problema de saúde', { timeout: 10_000 })
})

test('turma: "Marcar todos como Realizado" mostra Realizado em cada aluno sem recarregar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/agenda?v=day&d=2027-03-17')
  const panel = page.getByTestId('group-panel')
  await expect(async () => {
    await page.getByTestId('group-card').getByRole('button').first().click()
    await expect(panel).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await panel.getByTestId('group-mark-all').click()
  await accept(page, ptPT.agenda.group.markAllConfirm)
  const students = panel.getByTestId('group-student')
  await expect(students).toHaveCount(2)
  for (const i of [0, 1]) {
    await expect(students.nth(i)).toContainText(a.status.done, { timeout: 20_000 })
  }
})

test('ficha: desmarcar no painel atualiza a linha e o selo do painel sem recarregar', async ({
  page,
}) => {
  const { row, panel } = await openFromRecord(page, '18/03')
  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: a.late.clinic, exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: 'Outro', exact: true }).click()
  await accept(page, a.reason.save)
  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.cancelled, {
    timeout: 20_000,
  })
  await expect(row).toContainText(a.status.cancelled, { timeout: 10_000 })
})

test('ficha: marcar sessão de pacote pelo botão da ficha aparece na lista sem recarregar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/pacientes/${PACK_PAT}`)
  await expect(page.getByTestId('record-row')).toHaveCount(0)
  await page.getByRole('button', { name: ptPT.patients.schedule, exact: true }).first().click()
  const side = page.getByTestId('side-panel').last()
  await side
    .getByLabel(a.schedule.service, { exact: true })
    .selectOption({ label: 'Fisio Pacote Atualiza' })
  await side.getByLabel(a.schedule.when.date, { exact: true }).fill('2027-04-20')
  await side.getByLabel(a.schedule.when.start, { exact: true }).fill('12:00')
  await side.getByRole('button', { name: a.schedule.submit, exact: true }).click()
  await expect(page.getByTestId('record-row')).toHaveCount(1, { timeout: 20_000 })
})

test('ficha: desmarcar sessão de pacote fora do prazo atualiza o selo e a linha sem recarregar', async ({
  page,
}) => {
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind, sale_id, created_at)
     values ($1, $2, $3, $4, $5, now() + interval '3 hours', 60, 'scheduled', 'package', $6,
       now() - interval '2 hours')`,
      [
        '1a47c300-0000-4000-8000-0000000000b9',
        ORG,
        PACK_PAT,
        PACK_SERVICE,
        PAULO.userId,
        PACK_SALE,
      ],
    ),
  )
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/pacientes/${PACK_PAT}`)
  const row = page.getByTestId('record-row').filter({ hasNotText: '20/04' })
  await row.click()
  const panel = page.getByTestId('appointment-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: a.late.patient, exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: 'Outro', exact: true }).click()
  await accept(page, a.late.cancelLate)
  await expect(page.getByTestId('appointment-status')).toHaveText(/Desmarcado/, {
    timeout: 20_000,
  })
  await expect(row).toContainText(/Desmarcado/, { timeout: 10_000 })
})
