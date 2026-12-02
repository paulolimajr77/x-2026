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

test('em 390 px o painel lateral tem a largura da janela', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, 'admin.pt@teste.local')
  await page.goto('/playground')
  await page.getByRole('button', { name: ptPT.playground.openPanel }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // A entrada é animada: espera o painel parar encostado nas duas bordas.
  await expect
    .poll(async () => {
      const box = await dialog.boundingBox()
      return box ? [Math.round(box.x), Math.round(box.width), Math.round(box.height)] : null
    })
    .toEqual([0, 390, 800])
  // E a página de trás não ganha rolagem horizontal.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  // No computador o painel tem os 520 px do desenho, encostado à direita.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect
    .poll(async () => {
      const box = await dialog.boundingBox()
      return box ? [Math.round(box.x), Math.round(box.width), Math.round(box.height)] : null
    })
    .toEqual([920, 520, 900])
})

test('MoreMenu mostra nome e explicação, fecha com Esc e devolve o foco', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/playground')
  // O primeiro "…" é o do cabeçalho (o quadro de botões tem outro).
  const trigger = page.getByRole('button', { name: ptPT.shell.moreActions }).first()
  await trigger.click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByText(ptPT.playground.menuPanelLabel)).toBeVisible()
  await expect(menu.getByText(ptPT.playground.menuPanelDescription)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Clique fora também fecha, e o foco não se perde.
  await trigger.click()
  await expect(menu).toBeVisible()
  await page.mouse.click(5, 5)
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Uma ação do menu abre o painel; ao fechar o painel o foco volta ao botão do menu.
  await trigger.click()
  await menu.getByRole('menuitem', { name: ptPT.playground.menuPanelLabel }).click()
  await expect(page.getByTestId('side-panel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('a janela central não fecha no clique fora; Esc fecha e devolve o foco', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/playground')
  const opener = page.getByRole('button', { name: ptPT.playground.openDialog })
  // Guardado antes de abrir: com a janela aberta o botão some da árvore de acessibilidade.
  const openerElement = await opener.elementHandle()
  await opener.click()
  const dialog = page.getByTestId('center-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await page.mouse.click(5, 5)
  await expect(dialog).toBeVisible()
  // Trocar o conteúdo por uma confirmação (como no assistente de serviço) não perde o foco: ele
  // fica na janela nova, e ninguém tenta devolvê-lo ao botão de origem, que está atrás dela. A
  // tentativa não chega a focar o botão (a prisão de foco puxa de volta), mas aparece como uma
  // saída de foco com destino nele.
  await openerElement!.evaluate((el) =>
    document.addEventListener(
      'focusout',
      (event) => {
        if (event.relatedTarget === el) el.setAttribute('data-refocused', 'true')
      },
      true,
    ),
  )
  const openerRefocused = () => openerElement!.evaluate((el) => el.hasAttribute('data-refocused'))
  const hasFocus = async (testId: string) => {
    // Dá tempo de a janela anterior terminar de sair (ela devolve o foco com atraso).
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)))
    return page.getByTestId(testId).evaluate((el) => el.contains(document.activeElement))
  }
  await dialog.getByRole('button', { name: ptPT.playground.dialogNext }).click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  expect(await hasFocus('confirm-dialog')).toBe(true)
  expect(await openerRefocused()).toBe(false)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  expect(await hasFocus('center-dialog')).toBe(true)
  expect(await openerRefocused()).toBe(false)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
})
