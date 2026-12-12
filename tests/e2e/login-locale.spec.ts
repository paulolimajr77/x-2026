// Entrada (/login) no idioma do navegador, sem clínica ativa (tarefa 1.47, PR D).
import { expect, test } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }

test.describe('navegador em pt-PT', () => {
  test.use({ locale: 'pt-PT' })
  test('o /login sai em português de Portugal', async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto('/login')
    await expect(page.getByText(ptPT.login.password, { exact: true })).toBeVisible()
    await expect(page.getByText(ptPT.login.forgot)).toBeVisible()
    await expect(page.getByText(ptBR.login.forgot)).toHaveCount(0)
  })
})

test.describe('navegador em pt-BR', () => {
  test.use({ locale: 'pt-BR' })
  test('o /login sai em português do Brasil', async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto('/login')
    await expect(page.getByText(ptBR.login.password, { exact: true })).toBeVisible()
    await expect(page.getByText(ptBR.login.forgot)).toBeVisible()
    await expect(page.getByText(ptPT.login.forgot)).toHaveCount(0)
  })
})
