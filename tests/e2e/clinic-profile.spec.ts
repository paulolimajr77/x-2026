// Dados da clínica (tarefa 1.1) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'

// Os testes alteram a linha de dados da clínica PT: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ORG_BR = '0b000000-0000-4000-8000-000000000001'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

// Volta as duas linhas ao estado de clínica recém-criada (como postgres, só no banco local).
test.beforeEach(async () => {
  await db(
    `update public.clinic_profiles
        set account_type = 'company', legal_name = null, trade_name = null, tax_id = null,
            email = null, phone_e164 = null, postal_code = null, city = null, street = null,
            street_number = null, specialties = '{}', team_size = null
      where organization_id in ($1, $2)`,
    [ORG_PT, ORG_BR],
  )
})

test('admin.pt vê "Faltam 5 dados", completa o Contato e passa a ver "Faltam 3 dados"', async ({
  page,
}) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes')
  await expect(page.getByTestId('profile-missing')).toContainText('Faltam 5 dados')

  await page
    .getByTestId('card-contact')
    .getByRole('button', { name: ptPT.clinicProfile.edit })
    .click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.clinicProfile.labels.email).fill('contacto@exemplo.pt')
  await panel.getByLabel(ptPT.clinicProfile.labels.phone).fill('912 345 678')
  await panel.getByRole('button', { name: ptPT.clinicProfile.save }).click()
  await expect(panel).toHaveCount(0)

  await page.reload()
  await expect(page.getByTestId('profile-missing')).toContainText('Faltam 3 dados')
  const [row] = await db<{ phone_e164: string; email: string }>(
    'select phone_e164, email from public.clinic_profiles where organization_id = $1',
    [ORG_PT],
  )
  expect(row).toEqual({ phone_e164: '+351912345678', email: 'contacto@exemplo.pt' })
})

test('telefone inválido mostra o erro e não grava', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes')
  await page
    .getByTestId('card-contact')
    .getByRole('button', { name: ptPT.clinicProfile.edit })
    .click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.clinicProfile.labels.phone).fill('123')
  await panel.getByRole('button', { name: ptPT.clinicProfile.save }).click()
  await expect(panel.getByText(ptPT.clinicProfile.errors.invalidPhone)).toBeVisible()
  const [row] = await db<{ phone_e164: string | null }>(
    'select phone_e164 from public.clinic_profiles where organization_id = $1',
    [ORG_PT],
  )
  expect(row.phone_e164).toBeNull()
})

test('o rótulo do documento é NIF para admin.pt e CNPJ para admin.br', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes')
  await expect(
    page.getByTestId('card-identification').getByText('NIF', { exact: true }),
  ).toBeVisible()
  await page
    .getByTestId('card-identification')
    .getByRole('button', { name: ptPT.clinicProfile.edit })
    .click()
  await expect(page.getByTestId('side-panel').getByLabel('NIF')).toBeVisible()

  await page.context().clearCookies()
  await login(page, 'admin.br@teste.local')
  await page.goto('/configuracoes')
  await expect(
    page.getByTestId('card-identification').getByText('CNPJ', { exact: true }),
  ).toBeVisible()
  await page
    .getByTestId('card-identification')
    .getByRole('button', { name: ptBR.clinicProfile.edit })
    .click()
  await expect(page.getByTestId('side-panel').getByLabel('CNPJ')).toBeVisible()
})

test('prof.pt em /configuracoes recebe 404', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  const res = await page.goto('/configuracoes')
  expect(res?.status()).toBe(404)
})

test('envio recusado mantém "pessoa física" e o que foi digitado; reenviar grava isso', async ({
  page,
}) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes')
  await page
    .getByTestId('card-identification')
    .getByRole('button', { name: ptPT.clinicProfile.edit })
    .click()
  const panel = page.getByTestId('side-panel')
  const type = panel.getByLabel(ptPT.clinicProfile.accountType.label)
  await type.selectOption('individual')
  const name = panel.getByLabel(ptPT.clinicProfile.labels.legalName.individual)
  await name.fill('Maria Exemplo')
  await panel.getByLabel('NIF').fill('123')
  await panel.getByRole('button', { name: ptPT.clinicProfile.save }).click()
  await expect(panel.getByText(ptPT.clinicProfile.errors.invalidTaxId)).toBeVisible()
  await expect(type).toHaveValue('individual')
  await expect(name).toHaveValue('Maria Exemplo')
  await expect(panel.getByLabel('NIF')).toHaveValue('123')

  await panel.getByLabel('NIF').fill('')
  await panel.getByRole('button', { name: ptPT.clinicProfile.save }).click()
  await expect(panel).toHaveCount(0)
  const [row] = await db<{ account_type: string; legal_name: string }>(
    'select account_type, legal_name from public.clinic_profiles where organization_id = $1',
    [ORG_PT],
  )
  expect(row).toEqual({ account_type: 'individual', legal_name: 'Maria Exemplo' })
})
