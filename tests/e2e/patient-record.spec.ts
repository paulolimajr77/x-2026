// Ficha do paciente (tarefa 1.11) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'

test.describe.configure({ mode: 'serial' })

const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ID = '1b110000-0000-4000-8000-000000000001'
const SERVICE = '1b110000-0000-4000-8000-000000000002'
const PROFESSIONAL = '0a000000-0000-4000-8000-000000000003'
const m = ptPT.patients.record

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('admin.pt@teste.local')
  await page.locator('input[type="password"]').fill('senha-dev-local-123')
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const clearRecord = async () => {
  for (const table of ['appointments', 'finance_entries', 'sales']) {
    await db(`delete from public.${table} where organization_id = $1 and patient_id = $2`, [
      ORG_PT,
      ID,
    ])
  }
}
const clean = async () => {
  await clearRecord()
  await db('delete from public.patients where organization_id = $1 and id = $2', [ORG_PT, ID])
  await db('delete from public.services where organization_id = $1 and id = $2', [ORG_PT, SERVICE])
}
// O seed local não tem serviços: o teste cria o seu e exige que o atendimento tenha entrado.
async function book(startsAt: string) {
  const rows = await db(
    `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind)
     values ($1, $2, $3, $4, $5, 60, 'scheduled', 'courtesy') returning id`,
    [ORG_PT, ID, SERVICE, PROFESSIONAL, startsAt],
  )
  expect(rows).toHaveLength(1)
}
test.beforeAll(async () => {
  await clean()
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Serviço da ficha', 60, true, true, 5000)`,
    [SERVICE, ORG_PT],
  )
  await db(
    'insert into public.patients (id, organization_id, full_name, tax_id, phone_e164) values ($1, $2, $3, $4, $5)',
    [ID, ORG_PT, 'Maria Ficha', '123456789', '+351912000111'],
  )
})
test.afterAll(clean)

test('a ficha mostra os 4 quadros, revela o NIF e regista a leitura', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  await expect(page.getByRole('heading', { name: 'Maria Ficha' })).toBeVisible()
  const cards = page.getByTestId('record-cards')
  for (const title of [m.cardNext, m.cardRemaining, m.cardLastVisit, m.cardFinance]) {
    await expect(cards.getByText(title, { exact: true })).toBeVisible()
  }
  await expect(page.getByTestId('tax-id')).toHaveText('***456***')
  expect(await page.content()).not.toContain('123456789')
  for (const name of [ptPT.patients.schedule, ptPT.patients.newSale]) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByTestId('side-panel').first()).toBeVisible()
    await page.goto(`/pacientes/${ID}`)
  }
  await page.getByRole('button', { name: m.reveal }).click()
  await expect(page.getByTestId('tax-id')).toHaveText('123456789')
  const log = await db(
    "select 1 from app.audit_log where organization_id = $1 and entity = 'patient.tax_id' and entity_id = $2",
    [ORG_PT, ID],
  )
  expect(JSON.stringify(log)).toContain('1')
  for (const tab of [m.tab_finance, m.tab_sales, m.tab_appointments]) {
    await page.getByRole('link', { name: tab, exact: true }).last().click()
    await expect(page.getByText(m.empty).first()).toBeVisible()
  }
})

test('edita o nome sem apagar o documento nem os outros campos', async ({ page }) => {
  await db(
    "update public.patients set occupation = 'Pintora', city = 'Porto' where organization_id = $1 and id = $2",
    [ORG_PT, ID],
  )
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  await page.getByRole('button', { name: m.more }).click()
  await page.getByRole('menuitem', { name: m.edit, exact: true }).click()
  const form = page.getByTestId('patient-form')
  await expect(form.locator('input[name="tax_id"]')).toHaveValue('')
  await form.locator('input[name="full_name"]').fill('Maria Editada')
  await page.getByRole('button', { name: m.save, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Maria Editada' })).toBeVisible()
  const rows = await db(
    "select 1 from public.patients where organization_id = $1 and id = $2 and tax_id = '123456789' and occupation = 'Pintora' and city = 'Porto' and full_name = 'Maria Editada'",
    [ORG_PT, ID],
  )
  expect(JSON.stringify(rows)).toContain('1')
  await db(
    "update public.patients set full_name = 'Maria Ficha' where organization_id = $1 and id = $2",
    [ORG_PT, ID],
  )
})

test('cabeçalho, telefone formatado, tabelas e botão Guardar', async ({ page }) => {
  await db(
    "insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date, status, patient_id, category_id) values ($1, $2, $3, 5000, $4, $5, $6, (select id from public.finance_categories where organization_id = $1 and kind = 'income' limit 1))",
    [ORG_PT, 'income', 'Mensalidade antiga', '2020-01-10', 'pending', ID],
  )
  await book('2027-02-01T09:00:00Z')
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  await expect(page.getByTestId('record-since')).toContainText('Paciente desde')
  await expect(page.getByText('912 000 111')).toBeVisible()
  const table = page.getByRole('table', { name: m.tab_appointments })
  for (const head of [m.colNumber, m.colProfessional, m.colService, m.colRoom, m.colStatus]) {
    await expect(table.getByRole('columnheader', { name: head, exact: true })).toBeVisible()
  }
  await table.getByRole('link', { name: m.colDate }).click()
  await expect(page).toHaveURL(/ordem=asc/)
  await page.goto(`/pacientes/${ID}?aba=finance`)
  await expect(page.getByRole('table', { name: m.overdueTitle })).toContainText(
    'Mensalidade antiga',
  )
  await expect(page.getByRole('heading', { name: m.upcomingTitle })).toBeVisible()
  await page.goto(`/pacientes/${ID}?editar=1`)
  await expect(page.getByRole('button', { name: m.save, exact: true })).toBeVisible()
  await clearRecord()
})

test('quadros com pacotes, contagens das abas, totais e olho no documento', async ({ page }) => {
  await db(
    "update public.patients set birth_date = '1990-03-15' where organization_id = $1 and id = $2",
    [ORG_PT, ID],
  )
  for (const quantity of [5, 10]) {
    await db(
      `insert into public.sales (organization_id, patient_id, service_id, kind, quantity,
         full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
         client_request_id)
       values ($1, $2, $3, 'package', $4, 50000, 0, 50000, 1000, 'upfront', gen_random_uuid())`,
      [ORG_PT, ID, SERVICE, quantity],
    )
  }
  await book('2027-02-01T09:00:00Z')
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents,
       due_date, status, patient_id, category_id)
     values ($1, 'income', 'Parcela antiga', 65000, '2020-01-10', 'pending', $2,
       (select id from public.finance_categories where organization_id = $1 and kind = 'income' limit 1))`,
    [ORG_PT, ID],
  )
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  const cards = page.getByTestId('record-cards')
  await expect(cards).toContainText('15 restantes de 15')
  await expect(cards.getByRole('progressbar')).toBeVisible()
  await expect(cards).toContainText('Serviço da ficha com prof.pt')
  await expect(cards.getByText(m.overdueBadge, { exact: true })).toBeVisible()
  await expect(cards).toContainText('vencido em 1 parcela')
  await cards.getByRole('button', { name: 'Ver 2 pacotes' }).click()
  const popover = page.getByTestId('packages-popover')
  await expect(popover).toContainText(m.packagesTitle)
  await expect(popover).toContainText('5 restantes de 5')
  await expect(popover).toContainText('10 restantes de 10')
  await page.keyboard.press('Escape')
  await expect(page.getByText('15/03/1990')).toBeVisible()
  await expect(page.getByTestId('tab-count')).toHaveText('1 marcação')
  await page.getByRole('button', { name: m.reveal }).click()
  await expect(page.getByTestId('tax-id')).toHaveText('123456789')
  await page.getByRole('button', { name: m.hide }).click()
  await expect(page.getByTestId('tax-id')).toHaveText('***456***')
  await page.goto(`/pacientes/${ID}?aba=finance`)
  await expect(page.getByTestId('tab-count')).toHaveText('1 lançamento')
  const overdue = page.getByTestId('group-overdueTitle')
  await expect(overdue.getByRole('heading')).toHaveText(`${m.overdueTitle} · 1`)
  await expect(overdue.getByTestId('group-total')).toContainText('650,00')
  // Mais de 200 lançamentos: contagem e total continuam inteiros.
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents,
       due_date, status, patient_id, category_id)
     select $1, 'income', 'Parcela ' || n, 100,
       case when n <= 205 then date '2020-02-01' else date '2099-01-01' end, 'pending', $2,
       (select id from public.finance_categories where organization_id = $1 and kind = 'income' limit 1)
     from generate_series(1, 207) as n`,
    [ORG_PT, ID],
  )
  await page.reload()
  await expect(overdue.getByRole('heading')).toHaveText(`${m.overdueTitle} · 206`)
  await expect(overdue.getByTestId('group-total')).toContainText('855,00')
  const upcoming = page.getByTestId('group-upcomingTitle')
  await expect(upcoming.getByRole('heading')).toHaveText(`${m.upcomingTitle} · 2`)
  await expect(upcoming.getByTestId('group-total')).toContainText('2,00')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/pacientes/${ID}`)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(wide).toBeLessThanOrEqual(375)
  await clearRecord()
})

test('inativar e excluir pedem confirmação em janela', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${ID}`)
  const more = page.getByRole('button', { name: m.more })
  const pick = async (name: string) => {
    await more.click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await pick(m.inactivate)
  await page.getByRole('dialog').getByRole('button', { name: m.cancel }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(more).toBeFocused()
  await pick(m.inactivate)
  await page.getByRole('dialog').getByRole('button', { name: m.inactivateYes }).click()
  await expect(page.getByText(m.inactive, { exact: true })).toBeVisible()
  await pick(m.activate)
  // Ativar também pede confirmação (1.26b).
  await page
    .getByRole('dialog')
    .getByRole('button', { name: ptPT.confirmations.patientActivate.yes })
    .click()
  await expect(page.getByText(m.active, { exact: true })).toBeVisible()
  await book('2027-03-01T09:00:00Z')
  await page.reload()
  await pick(m.archive)
  await expect(page.getByRole('dialog')).toContainText('1 marcação em aberto')
  await page.getByRole('dialog').getByRole('button', { name: m.cancelAndArchive }).click()
  await page.getByRole('dialog').getByRole('button', { name: m.cancelAndArchiveYes }).click()
  await expect(page).toHaveURL(/\/pacientes$/)
  await expect(page.getByText('Maria Ficha')).toHaveCount(0)
  const open = await db(
    "select 1 from public.appointments where organization_id = $1 and patient_id = $2 and status = 'scheduled'",
    [ORG_PT, ID],
  )
  expect(open).toHaveLength(0)
})
