// Formas de pagamento (tarefas 1.4 e 1.4b) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

// Os testes alteram as linhas de formas de pagamento: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ORG_BR = '0b000000-0000-4000-8000-000000000001'
const PT = ptPT.paymentSettings

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const keys = (page: Page) =>
  page
    .getByTestId('payment-list')
    .locator('li')
    .evaluateAll((items) => items.map((li) => li.getAttribute('data-testid')))

const toggle = (page: Page, key: string) => page.getByTestId(`method-${key}`).getByRole('switch')
const nameOf = (page: Page, key: string) =>
  page.getByTestId(`method-${key}`).getByTestId('method-name')
const pencil = (page: Page, key: string) => page.getByTestId(`method-${key}`).getByRole('button')

const rowsOf = (orgId: string) =>
  db<{ method_key: string; accepted: boolean; name: string | null }>(
    `select method_key, accepted, name from public.org_payment_methods
      where organization_id = $1 order by method_key`,
    [orgId],
  )

test.beforeEach(async () => {
  await db('delete from public.org_payment_methods where organization_id in ($1, $2)', [
    ORG_PT,
    ORG_BR,
  ])
})

test.afterAll(async () => {
  await db('delete from public.org_payment_methods where organization_id in ($1, $2)', [
    ORG_PT,
    ORG_BR,
  ])
})

test('admin.br desliga e religa o Boleto: a linha não muda de lugar', async ({ page }) => {
  await login(page, 'admin.br@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toContainText('10 de 10')
  const before = await keys(page)

  await toggle(page, 'boleto').click()
  await expectConfirm(page, ptPT.paymentMethods.boleto)
  await dismiss(page)
  await expect(page.getByTestId('counter-accepted')).toContainText('10 de 10')
  await toggle(page, 'boleto').click()
  await accept(page, ptPT.confirmations.paymentOff.yes)
  await expect(page.getByTestId('counter-accepted')).toContainText('9 de 10')
  await expect(toggle(page, 'boleto')).not.toBeChecked()
  expect(await keys(page)).toEqual(before)
  expect(await rowsOf(ORG_BR)).toEqual([{ method_key: 'boleto', accepted: false, name: null }])

  // Ligar também pede confirmação (1.26b).
  await toggle(page, 'boleto').click()
  await expectConfirm(page, ptPT.paymentMethods.boleto)
  await dismiss(page)
  await expect(toggle(page, 'boleto')).not.toBeChecked()
  await toggle(page, 'boleto').click()
  await accept(page, ptBR.confirmations.paymentEnable.yes)
  await expect(page.getByTestId('counter-accepted')).toContainText('10 de 10')
})

test('admin.pt cria "Cheque", desliga Numerário, renomeia MB WAY e repõe o padrão', async ({
  page,
}) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toContainText('8 de 8')
  await expect(page.getByTestId('method-pix')).toHaveCount(0)
  await expect(page.getByTestId('method-wellhub')).toHaveCount(0)
  await expect(page.getByTestId('payment-notice')).toContainText(PT.notice.slice(0, 30))

  const panel = page.getByTestId('side-panel')
  await page.getByTestId('payment-new').click()
  await panel.getByLabel(PT.panel.name, { exact: true }).fill('Cheque')
  await panel.getByRole('button', { name: PT.panel.save, exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('counter-accepted')).toContainText('9 de 9')
  await expect(page.getByTestId('payment-list').locator('li').last()).toContainText('Cheque')

  const before = await keys(page)
  await toggle(page, 'cash').click()
  await accept(page, ptPT.confirmations.paymentOff.yes)
  await expect(page.getByTestId('counter-accepted')).toContainText('8 de 9')
  expect(await keys(page)).toEqual(before)

  await pencil(page, 'mbway').click()
  await panel.getByLabel(PT.panel.name, { exact: true }).fill('MB Way da clínica')
  await panel.getByRole('button', { name: PT.panel.save, exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(nameOf(page, 'mbway')).toHaveText('MB Way da clínica')

  await page.reload()
  await expect(nameOf(page, 'mbway')).toHaveText('MB Way da clínica')
  await expect(toggle(page, 'cash')).not.toBeChecked()
  await expect(page.getByTestId('payment-list')).toContainText('Cheque')
  // Renomear não religa nem desliga.
  await expect(toggle(page, 'mbway')).toBeChecked()

  await pencil(page, 'mbway').click()
  await panel.getByRole('button', { name: PT.panel.reset, exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(nameOf(page, 'mbway')).toHaveText(ptPT.paymentMethods.mbway)

  // A forma própria também liga e desliga, e muda de nome.
  const own = (await rowsOf(ORG_PT)).find((r) => r.name === 'Cheque')!.method_key
  await toggle(page, own).click()
  await accept(page, ptPT.confirmations.paymentOff.yes)
  await expect(page.getByTestId('counter-accepted')).toContainText('7 de 9')
  await pencil(page, own).click()
  await expect(panel.getByRole('button', { name: PT.panel.reset })).toHaveCount(0)
  await panel.getByLabel(PT.panel.name, { exact: true }).fill('Cheque visado')
  await panel.getByRole('button', { name: PT.panel.save, exact: true }).click()
  await expect(nameOf(page, own)).toHaveText('Cheque visado')
  await expect(toggle(page, own)).not.toBeChecked()
  expect(await rowsOf(ORG_PT)).toEqual([
    { method_key: 'cash', accepted: false, name: null },
    { method_key: own, accepted: false, name: 'Cheque visado' },
    { method_key: 'mbway', accepted: true, name: null },
  ])
  expect(await rowsOf(ORG_BR)).toEqual([])
})

test('a forma própria de uma clínica não aparece na outra', async ({ page }) => {
  await db(
    `insert into public.org_payment_methods (organization_id, method_key, name)
     values ($1, 'custom_00000000e2e00001', 'Cheque só de PT')`,
    [ORG_PT],
  )
  await login(page, 'admin.br@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toContainText('10 de 10')
  await expect(page.getByTestId('payment-list')).not.toContainText('Cheque só de PT')
})

test('nome repetido é recusado e o texto digitado fica', async ({ page }) => {
  await login(page, 'admin.br@teste.local')
  await page.goto('/configuracoes/pagamentos')
  const t = ptBR.paymentSettings
  const panel = page.getByTestId('side-panel')
  const input = panel.getByLabel(t.panel.name, { exact: true })
  const save = panel.getByRole('button', { name: t.panel.save, exact: true })

  await page.getByTestId('payment-new').click()
  await input.fill('Cheque')
  await save.click()
  await expect(panel).toHaveCount(0)

  await page.getByTestId('payment-new').click()
  // Igual a uma forma própria (outra caixa): recusa do banco.
  await input.fill('CHEQUE')
  await save.click()
  await expect(panel.getByRole('alert')).toHaveText(t.errors.duplicate_name)
  await expect(input).toHaveValue('CHEQUE')
  // Igual ao nome padrão de uma forma do país: recusa do servidor.
  await input.fill('dinheiro')
  await save.click()
  await expect(panel.getByRole('alert')).toHaveText(t.errors.duplicate_name)
  await expect(input).toHaveValue('dinheiro')
  // Só espaços.
  await input.fill('   ')
  await save.click()
  await expect(panel.getByRole('alert')).toHaveText(t.errors.invalid_name)
  await expect(input).toHaveValue('   ')

  expect((await rowsOf(ORG_BR)).map((r) => r.name)).toEqual(['Cheque'])
})

test.describe('quem só pode ver', () => {
  const OWNER = {
    userId: 'e14b0000-0000-4000-8000-000000000001',
    orgId: 'e14b0000-0000-4000-8000-00000000000a',
    slug: 'e2e-formas-leitura',
    orgName: 'Só Leitura',
    email: 'dona@teste14b.local',
    password: DEV_PASSWORD,
    role: 'admin' as const,
  }
  const VIEWER = {
    ...OWNER,
    userId: 'e14b0000-0000-4000-8000-000000000002',
    email: 've@teste14b.local',
    role: 'Profissional' as const,
    collaboratorType: 'health_professional' as const,
  }

  test.beforeAll(async () => {
    await createTempMember(OWNER)
    await addTempPerson(VIEWER)
    await db(
      `insert into public.role_permissions (organization_id, role_id, permission_key)
       select r.organization_id, r.id, 'clinic_settings.payment_methods_view'
         from public.roles r where r.organization_id = $1 and r.name = 'Profissional'`,
      [OWNER.orgId],
    )
  })
  test.afterAll(async () => {
    await removeTempMember(VIEWER)
    await removeTempMember(OWNER)
  })

  test('profissional com "ver" enxerga a lista sem chaves nem botões', async ({ page }) => {
    await login(page, VIEWER.email)
    await page.goto('/configuracoes/pagamentos')
    await expect(page.getByTestId('counter-accepted')).toContainText('8 de 8')
    await expect(page.getByText(PT.readOnly)).toBeVisible()
    await expect(page.getByRole('switch')).toHaveCount(0)
    await expect(page.getByTestId('payment-list').getByRole('button')).toHaveCount(0)
    await expect(page.getByTestId('payment-new')).toHaveCount(0)
  })
})

test('profissional (sem permissão de Configurações) não vê a tela', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toHaveCount(0)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(page.getByTestId('payment-new')).toHaveCount(0)
})
