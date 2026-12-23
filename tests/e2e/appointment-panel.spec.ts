// O painel do atendimento (tarefa 1.16), contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Clínica própria: paciente, serviço, venda, profissional e atendimentos criados por SQL. Março de
// 2027, um dia por caso.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'
import { accept, dismiss, expectConfirm, confirmModal } from './helpers/confirm'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const a = ptPT.agenda
const p = ptPT.agenda.panel
const ORG = '19e16000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e16000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-painel',
  orgName: 'Clínica E2E Painel',
  email: 'painel-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e16000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'painel-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19e16000-0000-4000-8000-0000000000e1'
const MARIA = '19e16000-0000-4000-8000-0000000000f1'
const RUI = '19e16000-0000-4000-8000-0000000000f2'
const SALE = '19e16000-0000-4000-8000-0000000000c1'
const appt = (n: number) => `19e16000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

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
     values ($1, $3, 'Maria Painel Teste', '+351912161001'),
            ($2, $3, 'Rui Painel Teste', '+351912161002')`,
    [MARIA, RUI, ORG],
  )
  // Pacote de 5 da Maria, pago à vista (sem lançamento aqui), valor da sessão 130,00.
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, MARIA, SERVICE, await addPack(ORG, SERVICE, 5, 65000)],
  )
  // Avulsos de 150,00 às 10:00 (Lisboa): dias 15 a 19 de março.
  for (const [n, patient] of [
    [15, MARIA],
    [16, MARIA],
    [17, MARIA],
    [18, MARIA],
    [19, RUI],
  ] as const) {
    await atAnyHour(ORG, () =>
      db(
        `insert into public.appointments (id, organization_id, patient_id, service_id,
         professional_user_id, starts_at, duration_min, charge_kind, price_cents)
       values ($1, $2, $3, $4, $5, $6, 60, 'single', 15000)`,
        [appt(n), ORG, patient, SERVICE, PAULO.userId, `2027-03-${n}T10:00:00Z`],
      ),
    )
  }
  // 1.47 B: dia 20 Realizada (pede motivo ao eliminar), dia 21 Agendada (não pede).
  for (const [n, status] of [
    [20, 'done'],
    [21, 'scheduled'],
  ] as const) {
    await atAnyHour(ORG, () =>
      db(
        `insert into public.appointments (id, organization_id, patient_id, service_id,
         professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
       values ($1, $2, $3, $4, $5, $6, 60, 'single', 15000, $7)`,
        [appt(n), ORG, RUI, SERVICE, PAULO.userId, `2027-03-${n}T10:00:00Z`, status],
      ),
    )
  }
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

/** O painel de cima (os de lançamento, edição e pacote abrem sobre o do atendimento). */
const top = (page: Page) => page.getByTestId('side-panel').last()
const card = (page: Page, patient: string) =>
  page.getByTestId('appointment-card').filter({ hasText: patient })

async function openAppointment(page: Page, day: number, patient: string) {
  await page.goto(`/agenda?v=day&d=2027-03-${day}`)
  // O cartão vem pronto do servidor: repete o clique até a página responder.
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await card(page, patient).getByRole('button').click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  await expect(page.getByTestId('appointment-panel')).toBeVisible({ timeout: 15_000 })
}

const entryOf = (n: number) =>
  db<{ amount_cents: string; status: string; paid_method: string | null }>(
    `select amount_cents, status, paid_method from public.finance_entries
      where organization_id = $1 and appointment_id = $2`,
    [ORG, appt(n)],
  )
const rowOf = (n: number) =>
  db<{ status: string; charge_kind: string; sale_id: string | null; hhmm: string }>(
    `select status, charge_kind, sale_id,
            to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm
       from public.appointments where organization_id = $1 and id = $2`,
    [ORG, appt(n)],
  )

test('receber por MB Way deixa a cobrança Paga e trava a exclusão', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 15, 'Maria Painel Teste')
  const panel = page.getByTestId('appointment-panel')
  await expect(page.getByTestId('appointment-charge')).toContainText('150,00')
  await expect(page.getByTestId('appointment-charge')).toContainText(p.pending)

  await panel.getByRole('button', { name: /^Receber/ }).click()
  await top(page).getByLabel(ptPT.finance.markPaid.method, { exact: true }).selectOption('mbway')
  await top(page)
    .getByRole('button', { name: ptPT.finance.item.confirmReceipt, exact: true })
    .click()
  await expect(page.getByTestId('appointment-charge')).toContainText(p.paid)
  expect(await entryOf(15)).toEqual([
    { amount_cents: '15000', status: 'paid', paid_method: 'mbway' },
  ])

  await expect(panel.getByRole('button', { name: new RegExp(p.usePackage) })).toBeDisabled()
  await panel.getByRole('tab', { name: p.tabs.finance }).click()
  const finance = page.getByTestId('appointment-finance')
  await expect(finance).toContainText('Ana Gestora')
  await expect(finance.getByRole('button', { name: p.finance.reopen })).toBeVisible()

  await panel.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem', { name: new RegExp(p.menu.delete) }).click()
  const dialog = page.getByTestId('center-dialog')
  await expect(dialog).toContainText(p.remove.paid)
  await expect(dialog.getByRole('button', { name: p.remove.confirm })).toHaveCount(0)
})

test('Desmarcado tira a receita do financeiro; o lembrete não cita o serviço', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 16, 'Maria Painel Teste')
  const panel = page.getByTestId('appointment-panel')

  await panel.getByRole('button', { name: new RegExp(p.reminder.title) }).click()
  const message = panel.getByLabel(p.reminder.message, { exact: true })
  await expect(message).toHaveValue(/Maria.*Clínica E2E Painel.*16\/03\/2027.*10:00.*Dr\. Paulo/)
  await expect(message).not.toHaveValue(/Fisioterapia/)
  await expect(panel.getByRole('link', { name: p.reminder.open })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/351912161001\?text=/,
  )

  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  await expectConfirm(page, /Joana|Maria|Carlos|Rita|Paciente/)
  await dismiss(page)
  await expect(page.getByTestId('appointment-status')).not.toHaveText(a.status.cancelled)
  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  // Desmarcar pede o motivo (1.27) e quem pediu (1.34).
  await confirmModal(page).getByRole('radio', { name: a.late.clinic, exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: 'Outro', exact: true }).click()
  await accept(page, a.reason.save)
  await expect(page.getByTestId('appointment-status-result')).toContainText(a.status.cancelled)
  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.cancelled)
  await expect(page.getByTestId('appointment-charge')).not.toContainText(p.pending)
  expect(await entryOf(16)).toEqual([])
  await page.goto('/financeiro/lancamentos?mes=2027-03')
  await expect(
    page.getByTestId('finance-entry').filter({ hasText: 'Venceu' }).filter({ hasText: '16/03' }),
  ).toHaveCount(0)
})

test('usar em um pacote mostra o antes e depois e remove a cobrança avulsa', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 17, 'Maria Painel Teste')
  await page
    .getByTestId('appointment-panel')
    .getByRole('button', { name: new RegExp(p.usePackage) })
    .click()
  const panel = top(page)
  await panel.getByRole('radio', { name: /restam 5 de 5/ }).click()
  const cells = panel.getByTestId('package-impact').locator('tr[data-row="unscheduled"] td')
  await expect(cells).toHaveText(['5', '4'])
  await expect(panel.getByTestId('package-charge')).toContainText('150,00')
  await expect(panel.getByTestId('package-charge')).toContainText('130,00')
  await panel.getByRole('button', { name: p.package.submit, exact: true }).click()
  await expect(page.getByTestId('appointment-charge')).toContainText(a.charge.package)
  expect(await rowOf(17)).toMatchObject([{ charge_kind: 'package', sale_id: SALE }])
  expect(await entryOf(17)).toEqual([])
})

test('editar remarca e atualiza a cobrança; excluir leva o pendente', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 18, 'Maria Painel Teste')
  await page.getByRole('button', { name: p.edit, exact: true }).click()
  const form = top(page)
  // 1.32-I: o preço gravado aparece só para leitura; mudar pede "Alterar preço" e justificativa.
  await expect(form.getByTestId('schedule-price-value')).toHaveText('150,00 €')
  await expect(form.getByText(p.editForm.willUpdate)).toBeVisible()
  await form.getByRole('button', { name: a.schedule.charge.changePrice, exact: true }).click()
  await expect(form.getByLabel('Valor (€)', { exact: true })).toHaveValue('150,00')
  await form.getByLabel('Valor (€)', { exact: true }).fill('120')
  await form.getByLabel(a.schedule.charge.priceNote, { exact: true }).fill('Desconto combinado')
  await form.getByLabel(a.schedule.when.start, { exact: true }).fill('11:00')
  await form.getByRole('button', { name: p.editForm.save, exact: true }).click()
  await expect(page.getByTestId('appointment-charge')).toContainText('120,00')
  expect(await rowOf(18)).toMatchObject([{ hhmm: '11:00', charge_kind: 'single' }])
  expect(await entryOf(18)).toMatchObject([{ amount_cents: '12000', status: 'pending' }])
  expect(
    await db<{ price_cents: string; price_note: string; price_changed_by: string }>(
      'select price_cents, price_note, price_changed_by from public.appointments where id = $1',
      [appt(18)],
    ),
  ).toEqual([
    { price_cents: '12000', price_note: 'Desconto combinado', price_changed_by: ADMIN.userId },
  ])

  await page
    .getByTestId('appointment-panel')
    .getByRole('button', { name: ptPT.shell.moreActions })
    .click()
  await page.getByRole('menuitem', { name: new RegExp(p.menu.delete) }).click()
  await page
    .getByTestId('center-dialog')
    .getByRole('button', { name: p.remove.confirm, exact: true })
    .click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(card(page, 'Maria Painel Teste')).toHaveCount(0)
  expect(await rowOf(18)).toEqual([])
  expect(await entryOf(18)).toEqual([])
})

test('vender um pacote novo: o atendimento vira a 1ª sessão', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 19, 'Rui Painel Teste')
  await page
    .getByTestId('appointment-panel')
    .getByRole('button', { name: new RegExp(p.usePackage) })
    .click()
  await top(page).getByRole('radio', { name: p.package.new }).click()
  await top(page).getByRole('button', { name: p.package.sell, exact: true }).click()
  const sale = top(page)
  await expect(sale).toContainText(ptPT.sales.panel.linkHint)
  await sale.getByRole('button', { name: /^Registar/ }).click()
  await expect(page.getByTestId('appointment-charge')).toContainText(a.charge.package)
  const [row] = await rowOf(19)
  expect(row.charge_kind).toBe('package')
  expect(row.sale_id).not.toBeNull()
  expect(await entryOf(19)).toEqual([])
})

test('o profissional vê o tipo de cobrança sem o valor, no celular', async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, PAULO.email)
  // A casca do celular esconde o nome da clínica: encolhe depois de entrar.
  await page.setViewportSize({ width: 390, height: 844 })
  await openAppointment(page, 19, 'Rui Painel Teste')
  const panel = page.getByTestId('side-panel')
  await expect(page.getByTestId('appointment-charge')).toContainText(a.charge.package)
  await expect(panel).not.toContainText('€')
  await openAppointment(page, 15, 'Maria Painel Teste')
  await expect(page.getByTestId('appointment-charge')).toContainText(a.charge.single)
  await expect(page.getByTestId('appointment-charge')).toContainText(p.paid)
  await expect(panel).not.toContainText('€')
  await panel.getByRole('tab', { name: p.tabs.finance }).click()
  await expect(page.getByTestId('appointment-finance')).toContainText(p.finance.hidden)
  await expect(panel).not.toContainText('150,00')
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

async function openDelete(page: Page) {
  await page
    .getByTestId('appointment-panel')
    .getByRole('button', { name: ptPT.shell.moreActions })
    .click()
  await page.getByRole('menuitem', { name: new RegExp(p.menu.delete) }).click()
  return page.getByTestId('center-dialog')
}
const deleteLog = () =>
  db<{ note: string | null }>(
    `select metadata ->> 'note' as note from app.audit_log
      where organization_id = $1 and entity = 'public.appointments' and entity_id = $2
        and action = 'delete'`,
    [ORG, appt(20)],
  )

test('eliminar uma marcação Realizada pede o motivo e o grava no registro', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 20, 'Rui Painel Teste')
  const dialog = await openDelete(page)
  const reason = dialog.getByTestId('appointment-remove-reason')
  const confirm = dialog.getByTestId('appointment-remove-confirm')
  await expect(reason).toBeVisible()
  await expect(confirm).toBeDisabled()
  await reason.fill('abcd')
  await expect(confirm).toBeDisabled()
  await reason.fill('Lançada por engano')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  expect(await rowOf(20)).toEqual([])
  // O registro de rodadas antigas (limpeza do afterAll, como postgres, sem motivo) pode estar junto.
  expect(await deleteLog()).toContainEqual({ note: 'Lançada por engano' })
})

test('eliminar uma marcação Agendada não pede motivo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await openAppointment(page, 21, 'Rui Painel Teste')
  const dialog = await openDelete(page)
  await expect(dialog.getByTestId('appointment-remove-reason')).toHaveCount(0)
  const confirm = dialog.getByTestId('appointment-remove-confirm')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  expect(await rowOf(21)).toEqual([])
})
