import { expect, test } from '@playwright/test'
import messages from '../../messages/pt-BR.json' with { type: 'json' }

test('a página inicial abre e mostra o título traduzido', async ({ page }) => {
  const response = await page.goto('/')

  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: messages.home.title })).toBeVisible()
})

test('/login responde 200 e mostra o campo de e-mail', async ({ page }) => {
  test.fixme(true, 'A tela de login chega na tarefa 0.7')

  const response = await page.goto('/login')

  expect(response?.status()).toBe(200)
  await expect(page.locator('input[type="email"]')).toBeVisible()
})
