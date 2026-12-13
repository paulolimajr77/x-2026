// Casca da área logada contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Locator, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { ensurePlatformAdmin } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'
import { totp } from './helpers/totp'
import { accept, confirmModal, dismiss, expectConfirm } from './helpers/confirm'

const DEV_PASSWORD = 'senha-dev-local-123'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // No celular o menu fica escondido: quem mostra o nome da clínica é a barra do topo.
  await expect(
    page
      .getByTestId('active-clinic-name')
      .or(page.getByTestId('topbar-clinic-name'))
      .filter({ visible: true }),
  ).toBeVisible()
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth)
const focusLost = (page: Page) =>
  page.evaluate(() => !document.activeElement || document.activeElement === document.body)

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
  await expect(menu.getByTestId('nav-channels')).toBeVisible()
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

  // Configurações não ganha rolagem horizontal, e o submenu é um botão.
  await page.goto('/configuracoes')
  await expect(page.getByTestId('settings-menu-button')).toBeVisible()
  expect(await pageWidth(page)).toBeLessThanOrEqual(390)
})

test('em 1440 px o menu é agrupado e o botão de recolher é lembrado', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, 'admin.pt@teste.local')
  const menu = page.getByTestId('sidebar-desktop')
  await expect(menu.getByText(ptPT.shell.groupCare, { exact: true })).toBeVisible()
  await expect(menu.getByText(ptPT.shell.groupBusiness, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: ptPT.shell.openMenu })).toBeHidden()

  // Sem caixa (página ainda carregando) vale NaN: nenhuma comparação passa e o poll insiste.
  const width = async () =>
    Math.round((await menu.getByTestId('nav-agenda').boundingBox())?.width ?? Number.NaN)
  expect(await width()).toBeGreaterThan(150)
  await menu.getByRole('button', { name: ptPT.shell.collapseMenu }).click()
  await expect.poll(width).toBeLessThan(60)
  await page.reload()
  await expect.poll(width).toBeLessThan(60)
  await menu.getByRole('button', { name: ptPT.shell.expandMenu }).click()
  await expect.poll(width).toBeGreaterThan(150)

  // Pelo teclado, recolher e expandir deixam o foco no mesmo botão.
  await menu.getByRole('button', { name: ptPT.shell.collapseMenu }).focus()
  await page.keyboard.press('Enter')
  const expand = menu.getByRole('button', { name: ptPT.shell.expandMenu })
  await expect(expand).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu.getByRole('button', { name: ptPT.shell.collapseMenu })).toBeFocused()
  await expect.poll(width).toBeGreaterThan(150)

  // No computador o submenu de Configurações fica fixo, sem botão para abrir.
  await page.goto('/configuracoes')
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await expect(page.getByTestId('settings-menu-button')).toBeHidden()
})

test('em 834 px o menu mostra só ícones e o submenu de Configurações vira painel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 834, height: 1100 })
  await login(page, 'admin.pt@teste.local')
  const menu = page.getByTestId('sidebar-desktop')
  const agenda = menu.getByTestId('nav-agenda')
  await expect(agenda).toBeVisible()
  await expect(agenda).toHaveAccessibleName(ptPT.nav.agenda)
  await expect
    .poll(async () => {
      const box = (await agenda.boundingBox())!
      return box.width >= 44 && box.width <= 56 && box.height >= 44
    })
    .toBe(true)

  // No menu de ícones, o cartão do usuário abre uma caixa com nome acessível.
  const userMenu = ptPT.shell.userMenu.replace('{name}', 'admin.pt')
  await menu.getByRole('button', { name: userMenu }).click()
  await expect(page.getByRole('dialog', { name: userMenu })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // O menu inteiro abre por cima, fecha com Esc e devolve o foco.
  const full = page.getByRole('button', { name: ptPT.shell.openFullMenu })
  await full.click()
  const drawer = page.getByTestId('drawer')
  await expect(drawer.getByText(ptPT.shell.groupCare, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(full).toBeFocused()

  await page.goto('/configuracoes')
  await expect(page.getByTestId('settings-nav')).toBeHidden()
  const button = page.getByTestId('settings-menu-button')
  await button.click()
  const sub = page.getByTestId('settings-drawer')
  await expect(sub.getByTestId('settings-nav-rooms')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sub).toHaveCount(0)
  await expect(button).toBeFocused()

  // Escolher uma tela fecha o painel.
  await button.click()
  await sub.getByTestId('settings-nav-rooms').click()
  await expect(page).toHaveURL(/\/configuracoes\/salas$/)
  await expect(sub).toHaveCount(0)

  // Painel aberto e a janela alarga: fecha, e o foco não se perde.
  await button.click()
  await expect(sub).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(sub).toHaveCount(0)
  await expect.poll(() => focusLost(page)).toBe(false)
})

test('em 834 px o Profissional não vê o submenu nem o item Configurações', async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1100 })
  await login(page, 'prof.pt@teste.local')
  await expect(page.getByTestId('sidebar-desktop').getByTestId('nav-agenda')).toBeVisible()
  for (const path of ['/', '/configuracoes']) {
    await page.goto(path)
    // Primeiro algo positivo: ausência em página que não carregou não prova nada.
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByTestId('sidebar-desktop').getByTestId('nav-agenda')).toBeVisible()
    await expect(page.getByTestId('settings-menu-button')).toHaveCount(0)
    await expect(page.getByTestId('nav-settings')).toHaveCount(0)
  }
})

test('menu aberto no celular e janela alargada: a gaveta some e o foco não se perde', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, 'admin.pt@teste.local')
  await page.getByRole('button', { name: ptPT.shell.openMenu }).click()
  const drawer = page.getByTestId('drawer')
  await expect(drawer).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(drawer).toHaveCount(0)
  await expect(page.getByTestId('sidebar-desktop')).toBeVisible()
  await expect.poll(() => focusLost(page)).toBe(false)
  // A página volta a aceitar cliques.
  await page.getByTestId('sidebar-desktop').getByTestId('nav-settings').click()
  await expect(page).toHaveURL(/\/configuracoes$/)
})

test('no celular dá para trocar de clínica pela gaveta, e ela se fecha', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, 'multi@teste.local')
  const name = page.getByTestId('topbar-clinic-name')
  await expect(name).toHaveText('Clínica Teste BR')
  await page.getByRole('button', { name: ptPT.shell.openMenu }).click()
  const drawer = page.getByTestId('drawer')
  await drawer.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: 'Clínica Teste PT' }).click()
  await expect(drawer).toHaveCount(0)
  await expect(name).toHaveText('Clínica Teste PT')
})

test('a aba Perfis de acesso tem o mesmo cabeçalho da aba Equipe', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  for (const path of ['/configuracoes/equipe', '/configuracoes/equipe?tab=roles']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: ptPT.team.title })).toBeVisible()
  }
  // O endereço antigo da aba leva à tela dos perfis.
  await expect(page).toHaveURL(/\/configuracoes\/perfis$/)
  await expect(page.getByTestId('role-card').first()).toBeVisible()
})

test('clicar na clínica já ativa só fecha a lista, sem enviar a troca', async ({ page }) => {
  await login(page, 'multi@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toHaveText('Clínica Teste BR')
  const switcher = page.getByTestId('clinic-switcher')
  await switcher.click()
  const list = page.getByRole('dialog', { name: ptBR.header.switchClinic })
  await expect(list).toBeVisible()
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  await list.getByRole('button', { name: 'Clínica Teste BR' }).click()
  await expect(list).toHaveCount(0)
  await expect(switcher).toBeFocused()
  // Um envio sairia na hora do clique; a folga cobre o pedido que demorasse a aparecer.
  await page.waitForTimeout(1000)
  expect(posts).toEqual([])
})

// Clínica e pessoa próprias deste teste: renomear as do seed quebraria os testes em paralelo.
const LONG_CLINIC = 'Clínica de Fisioterapia, Psicologia e Reabilitação Integrada do Atlântico'
const LONG_PERSON = 'Maria da Conceição Albuquerque de Vasconcelos e Sousa Magalhães Figueiredo'
const LONG: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012b5',
  orgId: '0b000000-0000-4000-8000-0000000012b5',
  slug: 'clinica-nome-longo',
  orgName: 'Clínica curta',
  email: 'nome.longo@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
  fullName: LONG_PERSON,
}

test('nomes muito longos em 390 px são cortados e não criam rolagem', async ({ page }) => {
  expect(LONG_CLINIC.length).toBeGreaterThanOrEqual(70)
  await createTempMember(LONG)
  // O helper renomeia para um nome com mais de 70 caracteres.
  await db('update public.organizations set name = $2 where id = $1', [LONG.orgId, LONG_CLINIC])
  try {
    await page.setViewportSize({ width: 390, height: 800 })
    await login(page, LONG.email)
    const cut = (testId: string) =>
      page
        .getByTestId(testId)
        .evaluate(
          (el) =>
            getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth,
        )
    await expect(page.getByTestId('topbar-clinic-name')).toHaveText(LONG_CLINIC)
    expect(await cut('topbar-clinic-name')).toBe(true)
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)

    await page.goto('/configuracoes')
    await expect(page.getByTestId('settings-menu-button')).toBeVisible()
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)

    await page.getByRole('button', { name: ptPT.shell.openMenu }).click()
    const drawer = page.getByTestId('drawer')
    await expect(drawer.getByText(LONG_PERSON)).toBeVisible()
    expect(await cut('active-clinic-name')).toBe(true)
    expect(await cut('user-name')).toBe(true)
    // Nada dentro da gaveta passa da largura dela.
    // (O botão de fechar fica de propósito ao lado da gaveta; a conta é sobre o menu.)
    expect(
      await drawer.getByRole('navigation').evaluate((el) => {
        const edge = el.closest('[data-testid="drawer"]')!.getBoundingClientRect().right
        return [...el.querySelectorAll('a, button')].every(
          (node) => node.getBoundingClientRect().right <= edge + 0.5,
        )
      }),
    ).toBe(true)
    await expect(drawer.getByRole('button', { name: ptPT.header.logout })).toBeInViewport()
  } finally {
    await removeTempMember(LONG)
  }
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

test('em 390 px a equipe vira cartões: rótulo em cada linha e botão de editar visível', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/equipe')
  const row = page.getByTestId('team-row').filter({ hasText: 'admin.pt@teste.local' })
  const cell = row.locator(`td[data-label="${ptPT.team.table.role}"]`)
  await expect(cell).toBeVisible()
  // O rótulo é desenhado pelo CSS (classe table-cards) a partir do data-label.
  await expect
    .poll(() => cell.evaluate((el) => getComputedStyle(el, '::before').content))
    .toBe(`"${ptPT.team.table.role}"`)
  const edit = row.getByRole('button', { name: ptPT.team.actions.edit, exact: true })
  // Centralizar: rolar "só se preciso" deixa o botão meio pixel fora da janela no Linux do CI.
  await edit.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(edit).toBeInViewport({ ratio: 0.99 })
  const box = (await edit.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(box.height).toBeGreaterThanOrEqual(44)
  expect(await pageWidth(page)).toBeLessThanOrEqual(390)
  // Nem a tabela rola de lado: o cartão cabe inteiro.
  expect(
    await page
      .getByTestId('team-table')
      .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth),
  ).toBe(0)

  // No computador volta a ser tabela, sem o rótulo repetido.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect
    .poll(() => cell.evaluate((el) => getComputedStyle(el, '::before').content))
    .toBe('none')
})

test('a tela de entrada mostra o logotipo e não rola de lado em 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/login')
  await expect(page.getByTestId('auth-logo')).toBeVisible()
  expect(await pageWidth(page)).toBeLessThanOrEqual(390)
})

test('a lista de clínicas não reabre sozinha depois de trocar por outro menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, 'multi@teste.local')
  const sidebar = page.getByTestId('sidebar-desktop')
  const name = sidebar.getByTestId('active-clinic-name')
  await expect(name).toHaveText('Clínica Teste BR')
  // Troca para a PT pelo menu fixo (que fica montado com o estado da lista).
  await sidebar.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: 'Clínica Teste PT' }).click()
  await expect(name).toHaveText('Clínica Teste PT')

  // Volta para a BR pela gaveta do tablet, que é outra cópia do menu.
  await page.setViewportSize({ width: 834, height: 1100 })
  await page.getByRole('button', { name: ptPT.shell.openFullMenu }).click()
  const drawer = page.getByTestId('drawer')
  await drawer.getByTestId('clinic-switcher').click()
  await page.evaluate(() => {
    new MutationObserver(() => {
      const open = document.querySelector(
        '[data-testid="sidebar-desktop"] [data-testid="clinic-switcher"][data-state="open"]',
      )
      if (open) document.body.setAttribute('data-reopened', 'true')
    }).observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  await page.getByRole('button', { name: 'Clínica Teste BR' }).click()
  await expect(drawer).toHaveCount(0)
  await expect(name).toHaveText('Clínica Teste BR')
  await page.waitForTimeout(500)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('body')).not.toHaveAttribute('data-reopened', 'true')
})

// Clínica própria com duas pessoas: inativar alguém do seed quebraria os testes em paralelo.
const TEAM_ADMIN: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012c2',
  orgId: '0b000000-0000-4000-8000-0000000012c2',
  slug: 'clinica-equipa-visual',
  orgName: 'Clínica da Equipa Visual',
  email: 'equipa.admin@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}
const TEAM_OTHER: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012c3',
  orgId: '0b000000-0000-4000-8000-0000000012c3',
  slug: 'clinica-equipa-outra',
  orgName: 'Clínica da Outra Pessoa',
  email: 'equipa.outra@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

test('editar membro tem "Inativar pessoa", com confirmação; em si mesmo não aparece', async ({
  page,
}) => {
  await createTempMember(TEAM_ADMIN)
  await createTempMember(TEAM_OTHER)
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'health_professional', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.name = 'Profissional'`,
    [TEAM_ADMIN.orgId, TEAM_OTHER.userId],
  )
  try {
    await login(page, TEAM_ADMIN.email)
    await page.goto('/configuracoes/equipe')
    const mine = page.getByTestId('team-row').filter({ hasText: TEAM_ADMIN.email })
    const other = page.getByTestId('team-row').filter({ hasText: TEAM_OTHER.email })
    const panel = page.getByTestId('side-panel')

    await mine.getByRole('button', { name: ptPT.team.actions.edit, exact: true }).click()
    await expect(panel).toBeVisible()
    await expect(panel.getByTestId('team-edit-deactivate')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    await other.getByRole('button', { name: ptPT.team.actions.edit, exact: true }).click()
    // A janela de confirmação abre com o foco em "Cancelar"; desistir devolve o foco a quem abriu.
    const opener = panel.getByTestId('team-edit-deactivate')
    await opener.click()
    await expectConfirm(page, TEAM_OTHER.email)
    await expect(
      confirmModal(page).getByRole('button', { name: 'Cancelar', exact: true }),
    ).toBeFocused()
    await dismiss(page)
    await expect(opener).toBeFocused()

    await panel.getByTestId('team-edit-deactivate').click()
    await accept(page, ptPT.confirmations.memberInactivate.yes)
    await expect(panel).toHaveCount(0)
    await expect(other.getByTestId('team-status')).toHaveText(ptPT.team.status.inactive)
    const [row] = await db<{ status: string }>(
      'select status from public.memberships where organization_id = $1 and user_id = $2',
      [TEAM_ADMIN.orgId, TEAM_OTHER.userId],
    )
    expect(row.status).toBe('inactive')
  } finally {
    await removeTempMember(TEAM_ADMIN)
    await removeTempMember(TEAM_OTHER)
  }
})

// Clínica própria (a semeadura cria horários e formas de pagamento): os testes das telas mudam e
// confirmam coisas nas clínicas do seed em paralelo.
const LAYOUT: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012c4',
  orgId: '0b000000-0000-4000-8000-0000000012c4',
  slug: 'clinica-colunas',
  orgName: 'Clínica das Colunas',
  email: 'colunas@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

const box = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!
/** Botões visíveis dentro de um bloco com menos de 44 px de altura. */
const lowButtons = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .evaluate((el) =>
      [...el.querySelectorAll('button, a[href], summary')]
        .filter((b) => b.getClientRects().length > 0 && b.getBoundingClientRect().height < 43.5)
        .map((b) => b.outerHTML.slice(0, 80)),
    )

test('horários (duas colunas viram uma) e formas de pagamento (lista com alvos de toque)', async ({
  page,
}) => {
  await createTempMember(LAYOUT)
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login(page, LAYOUT.email)

    await page.goto('/configuracoes/horarios')
    // O botão de confirmar fica no cabeçalho, e o aviso explica por quê.
    await expect(
      page
        .locator('header')
        .filter({ has: page.getByRole('heading', { level: 1, name: ptPT.hours.title }) })
        .getByRole('button', { name: ptPT.hours.confirm.button }),
    ).toBeVisible()
    await expect(page.getByTestId('confirm-hours-bar')).toContainText(ptPT.hours.confirm.text)
    const days = await box(page, 'card-hours')
    const holidays = await box(page, 'card-holidays')
    expect(holidays.x).toBeGreaterThanOrEqual(days.x + days.width)
    expect(Math.abs(holidays.y - days.y)).toBeLessThan(4)

    await page.setViewportSize({ width: 834, height: 1100 })
    // poll: os cartões ainda mudam de altura por um instante depois de a janela encolher.
    await expect
      .poll(async () => {
        const top = await box(page, 'card-hours')
        return (await box(page, 'card-holidays')).y - (top.y + top.height)
      })
      .toBeGreaterThanOrEqual(0)
    await expect.poll(() => lowButtons(page, 'card-hours')).toEqual([])
    await expect.poll(() => lowButtons(page, 'card-holidays')).toEqual([])
    await page.setViewportSize({ width: 390, height: 800 })
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)
    // No celular a ação continua na linha do feriado, ao lado do nome.
    const first = page.locator('[data-testid^="holiday-"]').first()
    const line = (await first.boundingBox())!
    const remove = (await first.getByRole('button').boundingBox())!
    expect(remove.x).toBeGreaterThan(line.x + line.width / 2)

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/configuracoes/pagamentos')
    // O aviso é o próprio subtítulo da página, como no desenho.
    await expect(page.locator('header').getByTestId('payment-notice')).toBeVisible()
    // Uma lista só, com a chave e o lápis na própria linha.
    await page.setViewportSize({ width: 834, height: 1100 })
    const row = page.getByTestId('method-mbway')
    // poll: o botão cresce com transição quando a janela encolhe.
    await expect
      .poll(async () => (await row.getByRole('button').boundingBox())!.height)
      .toBeGreaterThanOrEqual(43.5)
    // A chave é baixa no desenho; a área de toque dela é que tem 44 px.
    const touch = () =>
      row.getByRole('switch').evaluate((el) => {
        const r = el.getBoundingClientRect()
        const x = r.x + r.width / 2
        const y = r.y + r.height / 2
        return [-21.5, 21.5].every((dy) => el.contains(document.elementFromPoint(x, y + dy)))
      })
    await expect.poll(touch).toBe(true)
    await page.setViewportSize({ width: 390, height: 800 })
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)
  } finally {
    await removeTempMember(LAYOUT)
  }
})

const LAYOUT_SERVICE: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012c5',
  orgId: '0b000000-0000-4000-8000-0000000012c5',
  slug: 'clinica-janela-servico',
  orgName: 'Clínica da Janela',
  email: 'janela.servico@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

/** Medida arredondada de um elemento, para usar com expect.poll. */
const sizeOf = (target: Locator, side: 'width' | 'height') => async () =>
  Math.round((await target.boundingBox())![side])

test('janela do serviço no tablet: botões, abas, "…" e confirmação com pelo menos 44 px', async ({
  page,
}) => {
  await createTempMember(LAYOUT_SERVICE)
  await db(
    `insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ($1, 'Fisioterapia', 50, true, 4500),
            ($1, 'Consulta de psicologia com um nome de serviço bastante comprido', 60, true, 6000)`,
    [LAYOUT_SERVICE.orgId],
  )
  try {
    await page.setViewportSize({ width: 834, height: 1100 })
    await login(page, LAYOUT_SERVICE.email)
    await page.goto('/configuracoes/servicos')
    // "Editar" fica à vista em qualquer largura (a coluna de ações não some para o lado), e a
    // tabela cabe inteira no computador do desenho e no tablet.
    const outside = () =>
      page.getByTestId('services-table').evaluate((table) => {
        const limit = table.parentElement!.getBoundingClientRect().right + 0.5
        return [...table.querySelectorAll('tbody button')].filter(
          (b) => b.getBoundingClientRect().right > limit,
        ).length
      })
    const hidden = () =>
      page
        .getByTestId('services-table')
        .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)
    for (const width of [1101, 1440, 834, 701]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect.poll(outside, `"Editar" fora em ${width} px`).toBe(0)
      if (width === 1440 || width === 834) {
        await expect.poll(hidden, `sobra em ${width} px`).toBe(0)
      }
    }
    await page.setViewportSize({ width: 834, height: 1100 })
    await page
      .getByRole('button', { name: ptPT.services.rowEditNamed.replace('{name}', 'Fisioterapia') })
      .click()
    const dialog = page.getByTestId('service-dialog')
    await expect(dialog).toBeVisible()
    const more = dialog.getByRole('button', { name: ptPT.shell.moreActions })
    // A janela entra com animação e os botões têm transição: espera a medida assentar.
    await expect.poll(sizeOf(more, 'height')).toBeGreaterThanOrEqual(44)
    await expect.poll(sizeOf(more, 'width')).toBeGreaterThanOrEqual(44)
    // Rodapé, abas e fechar.
    for (const name of [ptPT.services.edit.cancel, ptPT.services.edit.save, ptPT.shell.close]) {
      const button = dialog.getByRole('button', { name, exact: true })
      await expect.poll(sizeOf(button, 'height'), name).toBeGreaterThanOrEqual(44)
    }
    for (const tab of await dialog.getByRole('tab').all()) {
      await expect.poll(sizeOf(tab, 'height')).toBeGreaterThanOrEqual(44)
    }
    // Confirmação de excluir: o botão ao lado do destrutivo é a mesma peça, do mesmo tamanho.
    await dialog.getByRole('button', { name: ptPT.shell.moreActions }).click()
    await page.getByRole('menuitem', { name: ptPT.services.edit.delete }).click()
    const confirm = page.getByTestId('delete-dialog')
    for (const name of [ptPT.services.edit.cancel, ptPT.services.edit.deleteConfirm]) {
      const button = confirm.getByRole('button', { name, exact: true })
      await expect(button).toHaveAttribute('data-slot', 'button')
      await expect.poll(sizeOf(button, 'height'), name).toBeGreaterThanOrEqual(44)
    }
  } finally {
    await removeTempMember(LAYOUT_SERVICE)
  }
})

// Administrador da plataforma só deste arquivo: abrir /admin/mfa mexe nos fatores da pessoa, e os
// outros arquivos rodam em paralelo.
const ENTRY_PLATFORM = '0e000000-0000-4000-8000-0000000012e7'

/** O que toda tela de entrada tem: um cartão, logotipo, um título, sem rolagem e alvos de 44 px. */
async function expectAuthCard(page: Page) {
  await expect(page.getByTestId('auth-card')).toHaveCount(1)
  await expect(page.getByTestId('auth-logo')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  expect(await pageWidth(page)).toBeLessThanOrEqual(390)
  const low = () =>
    page
      .getByTestId('auth-card')
      .evaluate((el) =>
        [...el.querySelectorAll('button, input:not([type="hidden"]), a[href]')]
          .filter((x) => x.getClientRects().length > 0 && x.getBoundingClientRect().height < 43.5)
          .map((x) => x.outerHTML.slice(0, 80)),
      )
  await expect.poll(low).toEqual([])
}

test('todas as telas de entrada usam o mesmo cartão', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 390, height: 800 })
  for (const path of ['/login', '/login/recuperar', '/auth/accept?token_hash=abc&type=invite']) {
    await page.goto(path)
    await expectAuthCard(page)
  }
  // Link inválido: mesmo cartão. Quem foi convidado não é mandado para a recuperação de senha
  // (ela não ativa o convite): o texto manda pedir o reenvio à clínica.
  await page.goto('/auth/accept')
  await expectAuthCard(page)
  await expect(page.getByTestId('accept-invalid')).toBeVisible()
  await expect(page.getByTestId('auth-card')).toContainText(ptBR.accept.invalidHelp)
  await expect(page.locator('a[href="/login/recuperar"]')).toHaveCount(0)
  await page.getByRole('link', { name: ptBR.accept.toLogin }).click()
  await expect(page).toHaveURL(/\/login$/)

  // Sem clínica, definir senha e segundo fator: com uma pessoa sem vínculo.
  await ensurePlatformAdmin(ENTRY_PLATFORM, 'plataforma.entrada@teste.local')
  await db('delete from auth.mfa_factors where user_id = $1', [ENTRY_PLATFORM])
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('plataforma.entrada@teste.local')
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).toHaveURL(/\/no-clinic$/)
  await expectAuthCard(page)
  await page.goto('/auth/set-password')
  await expectAuthCard(page)
  await page.goto('/admin/mfa')
  await expect(page.getByTestId('mfa-secret')).toBeVisible()
  await expectAuthCard(page)
})

// Pessoa deste teste que é administradora da plataforma E tem uma clínica em pt-PT.
const OWNER: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012c8',
  orgId: '0b000000-0000-4000-8000-0000000012c8',
  slug: 'clinica-do-dono',
  orgName: 'Clínica do Dono',
  email: 'dono.plataforma@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

test('a administração tem a casca da plataforma, em pt-BR, e cabe no tablet e no celular', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await createTempMember(OWNER)
  await db(
    `insert into public.platform_admins (user_id, reason) values ($1, 'usuário de teste E2E')`,
    [OWNER.userId],
  )
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login(page, OWNER.email)
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin\/mfa$/)
    const secret = (await page.getByTestId('mfa-secret').textContent())?.trim() ?? ''
    // A clínica é pt-PT, mas a administração fala pt-BR.
    await page.getByLabel(ptBR.admin.mfa.code).fill(totp(secret))
    await page.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
    await expect(page).toHaveURL(/\/admin$/)

    await expect(
      page.getByRole('heading', { level: 1, name: ptBR.admin.dashboardTitle }),
    ).toBeVisible()
    await expect(page.getByText(ptBR.admin.modeNotice)).toBeVisible()
    await expect(page.getByRole('link', { name: ptBR.admin.exitToClinic })).toHaveAttribute(
      'href',
      '/',
    )
    // Só o que funciona: Painel, Clínicas, E-mail, IA e WhatsApp.
    const menu = page.getByTestId('sidebar-desktop')
    await expect(menu.getByRole('link')).toHaveText([
      ptBR.admin.dashboard,
      ptBR.admin.clinics,
      ptBR.adminEmail.nav,
      ptBR.adminAi.nav,
      ptBR.adminWaha.nav,
    ])

    await menu.getByTestId('admin-nav-clinics').click()
    await expect(page).toHaveURL(/\/admin\/clinics$/)
    await expect(menu.getByTestId('admin-nav-clinics')).toHaveAttribute('aria-current', 'page')

    // Busca e filtros cabem numa linha no computador e no tablet.
    const middle = async (name: 'search' | 'apply') => {
      const target =
        name === 'search'
          ? page.getByRole('searchbox', { name: ptBR.admin.list.search })
          : page.getByRole('button', { name: ptBR.admin.list.apply })
      const b = (await target.boundingBox())!
      return b.y + b.height / 2
    }
    for (const width of [1440, 834]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect
        .poll(async () => Math.abs((await middle('search')) - (await middle('apply'))))
        .toBeLessThan(4)
    }

    // Tablet: menu só de ícones, com botão que abre o menu inteiro.
    await page.setViewportSize({ width: 834, height: 1100 })
    await page.getByRole('button', { name: ptBR.shell.openFullMenu }).click()
    await expect(page.getByTestId('drawer').getByTestId('admin-nav-email')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('drawer')).toHaveCount(0)

    // Celular: a lista vira cartões, com "Abrir" à vista, e nada rola de lado.
    await page.setViewportSize({ width: 390, height: 800 })
    const row = page.getByTestId(`clinic-row-${OWNER.slug}`)
    await expect(row.locator(`td[data-label="${ptBR.admin.list.members}"]`)).toBeVisible()
    const open = row.getByRole('link', { name: ptBR.admin.list.open, exact: true })
    await open.scrollIntoViewIfNeeded()
    await expect(open).toBeInViewport({ ratio: 1 })
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)
    // Os filtros têm largura para mostrar a escolha inteira.
    for (const name of [ptBR.admin.list.countryFilter, ptBR.admin.list.statusFilter]) {
      const select = (await page.getByRole('combobox', { name }).boundingBox())!
      expect(select.width, name).toBeGreaterThanOrEqual(145)
    }

    await open.click()
    await expect(page).toHaveURL(new RegExp(`/admin/clinics/${OWNER.orgId}$`))
    await page.getByTestId('clinic-tab-members').click()
    await expect(page.getByTestId('members-table')).toBeVisible()
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)

    await page.getByRole('button', { name: ptBR.shell.openMenu }).click()
    await page.getByTestId('drawer').getByTestId('admin-nav-email').click()
    await expect(page).toHaveURL(/\/admin\/email$/)
    await expect(page.getByTestId('drawer')).toHaveCount(0)
    await expect(page.getByTestId('email-send-test')).toBeVisible()
    expect(await pageWidth(page)).toBeLessThanOrEqual(390)

    await page.getByRole('link', { name: ptBR.admin.exitToClinic }).click()
    await expect(page.getByTestId('topbar-clinic-name')).toHaveText(OWNER.orgName)
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-PT')
  } finally {
    await db('delete from public.platform_admins where user_id = $1', [OWNER.userId])
    await removeTempMember(OWNER)
  }
})
