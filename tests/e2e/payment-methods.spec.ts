// Formas de pagamento (tarefa 1.4) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'

// Os testes alteram as linhas de formas de pagamento: um de cada vez.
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

test.beforeEach(async () => {
  await db('delete from public.org_payment_methods where organization_id in ($1, $2)', [
    ORG_PT,
    ORG_BR,
  ])
})

test('admin.br remove Boleto: ele vai para "Não aceitos" e o contador mostra 9 de 10', async ({
  page,
}) => {
  await login(page, 'admin.br@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toContainText('10 de 10')
  await expect(page.getByTestId('column-refused').getByTestId('method-boleto')).toHaveCount(0)

  await page
    .getByTestId('column-accepted')
    .getByRole('button', { name: new RegExp(`${ptBR.paymentSettings.remove}.*Boleto`) })
    .click()

  await expect(page.getByTestId('counter-accepted')).toContainText('9 de 10')
  await expect(page.getByTestId('column-refused').getByTestId('method-boleto')).toBeVisible()
  await expect(page.getByTestId('column-accepted').getByTestId('method-boleto')).toHaveCount(0)

  const rows = await db<{ method_key: string; accepted: boolean }>(
    'select method_key, accepted from public.org_payment_methods where organization_id = $1',
    [ORG_BR],
  )
  expect(rows).toEqual([{ method_key: 'boleto', accepted: false }])

  // Voltar: "Aceitar" traz o boleto de volta.
  await page
    .getByTestId('column-refused')
    .getByRole('button', { name: new RegExp(`${ptBR.paymentSettings.accept}.*Boleto`) })
    .click()
  await expect(page.getByTestId('counter-accepted')).toContainText('10 de 10')
})

test('admin.pt vê só as formas de Portugal, sem o grupo de plataformas', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toContainText('8 de 8')
  await expect(page.getByTestId('method-mbway')).toBeVisible()
  await expect(page.getByTestId('method-pix')).toHaveCount(0)
  await expect(page.getByTestId('method-wellhub')).toHaveCount(0)
  await expect(page.getByTestId('payment-notice')).toContainText(
    ptPT.paymentSettings.notice.slice(0, 30),
  )
})

test('profissional (sem permissão de Configurações) não vê a tela', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  await page.goto('/configuracoes/pagamentos')
  await expect(page.getByTestId('counter-accepted')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: new RegExp(ptPT.paymentSettings.remove) }),
  ).toHaveCount(0)
})
