import { expect, test } from '@playwright/test'
import messages from '../../messages/pt-BR.json' with { type: 'json' }

test('sem sessão, a página inicial leva ao login traduzido', async ({ page }) => {
  await page.goto('/')

  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { level: 1, name: messages.login.title })).toBeVisible()
})

test('/login responde 200 e mostra o campo de e-mail', async ({ page }) => {
  const response = await page.goto('/login')

  expect(response?.status()).toBe(200)
  await expect(page.locator('input[type="email"]')).toBeVisible()
})
