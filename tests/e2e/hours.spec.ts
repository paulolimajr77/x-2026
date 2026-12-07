// Horários e feriados (tarefa 1.3) contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Datas fixas em 2027 (?ano=2027), para não depender do dia em que o teste roda.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

// Os testes alteram os horários e feriados da clínica PT: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ORG_BR = '0b000000-0000-4000-8000-000000000001'
const h = ptPT.hours

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

// Volta as duas clínicas ao estado de clínica recém-criada (como postgres, só no banco local).
test.beforeEach(async () => {
  await db(
    `update public.business_hours
        set is_open = weekday <= 5,
            opens_at = case when weekday <= 5 then time '08:00' end,
            closes_at = case when weekday <= 5 then time '18:00' end
      where organization_id in ($1, $2)`,
    [ORG_PT, ORG_BR],
  )
  await db('delete from public.clinic_holidays where organization_id in ($1, $2)', [ORG_PT, ORG_BR])
  await db(
    'update public.org_settings set hours_confirmed_at = null where organization_id in ($1, $2)',
    [ORG_PT, ORG_BR],
  )
})

test('admin.pt abre o sábado 09:00-13:00, confirma, recarrega e continua', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/horarios?ano=2027')
  await expect(page.getByTestId('confirm-hours-bar')).toBeVisible()

  const saturday = page.getByTestId('day-6')
  await saturday.locator('summary').click()
  await saturday.getByRole('button', { name: h.hoursCard.open, exact: true }).click()
  await saturday.getByLabel(h.hoursCard.start).fill('09:00')
  await saturday.getByLabel(h.hoursCard.end).fill('13:00')
  await page.getByRole('button', { name: h.hoursCard.save }).click()
  await expect(page.getByText(h.hoursCard.saved)).toBeVisible()

  await page.getByRole('button', { name: h.confirm.button }).click()
  await expect(page.getByTestId('confirm-hours-bar')).toHaveCount(0)

  await page.reload()
  await expect(page.getByTestId('confirm-hours-bar')).toHaveCount(0)
  await expect(page.getByTestId('day-6')).toContainText('09:00 – 13:00')
  const [row] = await db<{ is_open: boolean; opens_at: string; closes_at: string }>(
    `select is_open, opens_at::text, closes_at::text from public.business_hours
      where organization_id = $1 and weekday = 6`,
    [ORG_PT],
  )
  expect(row).toEqual({ is_open: true, opens_at: '09:00:00', closes_at: '13:00:00' })
  const [settings] = await db<{ confirmed: boolean }>(
    'select hours_confirmed_at is not null as confirmed from public.org_settings where organization_id = $1',
    [ORG_PT],
  )
  expect(settings.confirmed).toBe(true)
})

test('fim antes do início mostra o erro e não grava', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/horarios?ano=2027')
  const monday = page.getByTestId('day-1')
  await monday.locator('summary').click()
  await monday.getByLabel(h.hoursCard.end).fill('07:00')
  await page.getByRole('button', { name: h.hoursCard.save }).click()
  await expect(monday.getByText(h.errors.endBeforeStart)).toBeVisible()
  const [row] = await db<{ closes_at: string }>(
    'select closes_at::text from public.business_hours where organization_id = $1 and weekday = 1',
    [ORG_PT],
  )
  expect(row.closes_at).toBe('18:00:00')
})

test('admin.pt acrescenta "Feriado municipal" 13/06 e tira "Corpo de Deus"', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/horarios?ano=2027')
  await expect(page.getByTestId('holiday-2027-05-27')).toContainText(ptPT.holidays.corpus_christi)

  const form = page.getByTestId('new-holiday')
  await form.getByLabel(h.holidays.name).fill('Feriado municipal')
  await form.getByLabel(h.holidays.day).fill('13')
  await form.getByLabel(h.holidays.month).selectOption('6')
  await form.getByRole('button', { name: h.holidays.create }).click()
  await expect(page.getByTestId('holiday-2027-06-13')).toContainText('Feriado municipal')

  await page
    .getByTestId('holiday-2027-05-27')
    .getByRole('button', { name: h.holidays.remove })
    .click()
  await expectConfirm(page, ptPT.holidays.corpus_christi)
  await dismiss(page)
  await expect(page.getByTestId('holiday-2027-05-27')).toBeVisible()
  await page
    .getByTestId('holiday-2027-05-27')
    .getByRole('button', { name: h.holidays.remove })
    .click()
  await accept(page, ptPT.confirmations.holidayRemove.yes)
  await expect(page.getByTestId('holiday-2027-05-27')).toHaveCount(0)
  await expect(page.getByTestId('holidays-removed')).toContainText(ptPT.holidays.corpus_christi)

  await page.reload()
  await expect(page.getByTestId('holiday-2027-05-27')).toHaveCount(0)
  await expect(page.getByTestId('holiday-2027-06-13')).toBeVisible()

  // Devolver o nacional.
  await page
    .getByTestId('holidays-removed')
    .getByRole('button', { name: h.holidays.restore })
    .click()
  // Devolver também pede confirmação (1.26b).
  await expectConfirm(page, ptPT.holidays.corpus_christi)
  await dismiss(page)
  await expect(page.getByTestId('holiday-2027-05-27')).toHaveCount(0)
  await page
    .getByTestId('holidays-removed')
    .getByRole('button', { name: h.holidays.restore })
    .click()
  await accept(page, ptPT.confirmations.holidayRestore.yes)
  await expect(page.getByTestId('holiday-2027-05-27')).toBeVisible()
})

test('30/02 é recusado com mensagem', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/horarios?ano=2027')
  const form = page.getByTestId('new-holiday')
  await form.getByLabel(h.holidays.name).fill('Impossível')
  await form.getByLabel(h.holidays.day).fill('30')
  await form.getByLabel(h.holidays.month).selectOption('2')
  await form.getByRole('button', { name: h.holidays.create }).click()
  await expect(form.getByText(h.errors.invalidDay)).toBeVisible()
  const [count] = await db<{ n: number }>(
    'select count(*)::int as n from public.clinic_holidays where organization_id = $1',
    [ORG_PT],
  )
  expect(count.n).toBe(0)
})

test('prof.pt (sem permissões de Configurações) recebe 404 em horários', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  const res = await page.goto('/configuracoes/horarios')
  expect(res?.status()).toBe(404)
})

test('envio recusado mantém o feriado digitado', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/horarios?ano=2027')
  const form = page.getByTestId('new-holiday')
  await form.getByLabel(h.holidays.name).fill('Impossível')
  await form.getByLabel(h.holidays.day).fill('30')
  await form.getByLabel(h.holidays.month).selectOption('2')
  await form.getByRole('button', { name: h.holidays.create }).click()
  await expect(form.getByText(h.errors.invalidDay)).toBeVisible()
  await expect(form.getByLabel(h.holidays.name)).toHaveValue('Impossível')
  await expect(form.getByLabel(h.holidays.day)).toHaveValue('30')
  await expect(form.getByLabel(h.holidays.month)).toHaveValue('2')
})
