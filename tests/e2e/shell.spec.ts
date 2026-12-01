// Casca da área logada contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }

const DEV_PASSWORD = 'senha-dev-local-123'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

test('o Profissional do seed não vê Financeiro nem Configurações', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  const menu = page.getByTestId('sidebar-desktop')
  await expect(menu.getByTestId('nav-home')).toBeVisible()
  await expect(menu.getByTestId('nav-agenda')).toBeVisible()
  await expect(menu.getByTestId('nav-finance')).toHaveCount(0)
  await expect(menu.getByTestId('nav-settings')).toHaveCount(0)
})

test('o Administrador vê o menu completo da clínica', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  const menu = page.getByTestId('sidebar-desktop')
  await expect(menu.getByTestId('nav-finance')).toBeVisible()
  await expect(menu.getByTestId('nav-settings')).toBeVisible()
  await expect(menu.getByTestId('nav-home')).toHaveText(ptPT.nav.home)
})

test('em 390 px o menu vira gaveta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, 'admin.pt@teste.local')
  await expect(page.getByTestId('sidebar-desktop')).toBeHidden()
  const toggle = page.getByRole('button', { name: ptPT.shell.openMenu })
  await toggle.click()
  const drawer = page.getByTestId('drawer')
  await expect(drawer.getByTestId('nav-agenda')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(toggle).toBeFocused()
})

test('SidePanel abre, Esc fecha e o foco volta ao botão', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/playground')
  const opener = page.getByRole('button', { name: ptPT.playground.openPanel })
  await opener.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  // Digitar no painel não rouba o foco, e Tab não escapa dele.
  const field = dialog.getByRole('textbox')
  await field.focus()
  await page.keyboard.type('abc')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('abc')
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
})
