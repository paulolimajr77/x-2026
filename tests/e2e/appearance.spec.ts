// Aparência da clínica (tarefa 1.24) contra o Supabase LOCAL (ver login.spec.ts).
// Usa clínicas e pessoas próprias: a aparência das clínicas do seed nunca muda (outros testes,
// que rodam em paralelo, medem as telas delas).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

// Os testes mudam a aparência das mesmas clínicas: um de cada vez.
test.describe.configure({ mode: 'serial' })

const t = ptPT.appearance
const PASSWORD = 'senha-dev-local-123'

const ADMIN: TempMember = {
  userId: 'e1240000-0000-4000-8000-000000000001',
  orgId: 'e1240000-0000-4000-8000-00000000000a',
  slug: 'e2e-aparencia-a',
  orgName: 'Aparência A',
  email: 'aparencia.a@teste124.local',
  password: PASSWORD,
  role: 'admin',
}
const OTHER: TempMember = {
  userId: 'e1240000-0000-4000-8000-000000000002',
  orgId: 'e1240000-0000-4000-8000-00000000000b',
  slug: 'e2e-aparencia-b',
  orgName: 'Aparência B',
  email: 'aparencia.b@teste124.local',
  password: PASSWORD,
  role: 'admin',
}
const PROF: TempMember = {
  userId: 'e1240000-0000-4000-8000-000000000003',
  orgId: 'e1240000-0000-4000-8000-00000000000c',
  slug: 'e2e-aparencia-c',
  orgName: 'Aparência C',
  email: 'aparencia.c@teste124.local',
  password: PASSWORD,
  role: 'Profissional',
}

const DEFAULT = {
  theme: 'light',
  accent: '#0A6E78',
  font_size: 'default',
  border_width: 'thin',
  radius: 'soft',
}

type Row = typeof DEFAULT

async function saved(orgId: string): Promise<Row> {
  const rows = await db<Row>(
    `select theme, accent, font_size, border_width, radius
       from public.clinic_appearance where organization_id = $1`,
    [orgId],
  )
  return rows[0]
}

async function setAppearance(orgId: string, values: Partial<Row>) {
  const next = { ...DEFAULT, ...values }
  await db(
    `update public.clinic_appearance
        set theme = $2, accent = $3, font_size = $4, border_width = $5, radius = $6
      where organization_id = $1`,
    [orgId, next.theme, next.accent, next.font_size, next.border_width, next.radius],
  )
}

test.beforeAll(async () => {
  for (const member of [ADMIN, OTHER, PROF]) await createTempMember(member)
  // A pessoa de A também administra B (para trocar de clínica).
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'administrative', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.is_protected`,
    [OTHER.orgId, ADMIN.userId],
  )
})

test.afterAll(async () => {
  for (const member of [ADMIN, OTHER, PROF]) await removeTempMember(member)
})

test.beforeEach(async () => {
  for (const member of [ADMIN, OTHER, PROF]) await setAppearance(member.orgId, {})
})

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(
    page
      .getByTestId('active-clinic-name')
      .or(page.getByTestId('topbar-clinic-name'))
      .filter({ visible: true }),
  ).toBeVisible()
}

const root = (page: Page) => page.locator('html')
const rootVar = (page: Page, name: string) =>
  page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name)
const css = (page: Page, selector: string, property: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property)

const choose = (page: Page, group: string, value: string) =>
  page.getByTestId(`option-${group}-${value}`).click()
const chosen = (page: Page, group: string, value: string) =>
  expect(page.getByTestId(`option-${group}-${value}`).getByRole('radio')).toBeChecked()
const code = (page: Page) => page.getByRole('textbox', { name: t.accent.code })
const save = (page: Page) => page.getByRole('button', { name: t.save, exact: true })
const toggle = (page: Page) => page.getByTestId('theme-toggle').filter({ visible: true })

async function expectDefaultRoot(page: Page) {
  await expect(root(page)).toHaveAttribute('data-theme', 'light')
  await expect(root(page)).toHaveAttribute('data-fs', 'default')
  await expect(root(page)).toHaveAttribute('data-bw', 'thin')
  await expect(root(page)).toHaveAttribute('data-radius', 'soft')
  await expect.poll(() => rootVar(page, '--pf')).toBe('#0A6E78')
}

test('mudar tema e cor, guardar e recarregar; a outra clínica não muda; repor volta ao padrão', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/configuracoes')
  await page.getByTestId('settings-nav-appearance').click()
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible()
  await expectDefaultRoot(page)

  await choose(page, 'theme', 'dark')
  await code(page).fill('#5b2a86')
  await choose(page, 'font_size', 'large')
  await choose(page, 'border_width', 'strong')
  await choose(page, 'radius', 'round')
  // Antes de guardar, só a pré-visualização muda.
  const preview = page.getByTestId('appearance-preview')
  await expect(preview).toHaveAttribute('data-theme', 'dark')
  await expect(preview).toHaveAttribute('data-bw', 'strong')
  await expectDefaultRoot(page)
  await expect(page.getByTestId('accent-adjusted')).toBeVisible()

  await save(page).click()
  await expect(page.getByTestId('appearance-notice')).toHaveText(t.saved)
  expect(await saved(ADMIN.orgId)).toEqual({
    theme: 'dark',
    accent: '#5B2A86',
    font_size: 'large',
    border_width: 'strong',
    radius: 'round',
  })
  expect(await saved(OTHER.orgId)).toEqual(DEFAULT)

  for (const step of ['sem recarregar', 'depois de recarregar']) {
    if (step === 'depois de recarregar') await page.reload()
    await expect(root(page), step).toHaveAttribute('data-theme', 'dark')
    await expect(root(page), step).toHaveAttribute('data-fs', 'large')
    await expect(root(page), step).toHaveAttribute('data-bw', 'strong')
    await expect(root(page), step).toHaveAttribute('data-radius', 'round')
    await expect.poll(() => css(page, 'body', 'background-color')).toBe('rgb(20, 20, 20)')
    await expect.poll(() => css(page, 'body', 'font-size')).toBe('16px')
    // O botão usa a cor escolhida, com texto claro.
    const button = `button[type="submit"][form]`
    await expect.poll(() => css(page, button, 'background-color')).toBe('rgb(91, 42, 134)')
    expect(await css(page, button, 'color')).toBe('rgb(255, 255, 255)')
    expect(await css(page, button, 'border-top-width')).toBe('3px')
    expect(await css(page, button, 'font-size')).toBe('16px')
  }
  await chosen(page, 'theme', 'dark')
  await chosen(page, 'radius', 'round')
  await expect(code(page)).toHaveValue('#5B2A86')

  // Trocar de clínica troca a aparência (e o formulário), e voltar traz a de antes.
  await page.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: OTHER.orgName }).click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(OTHER.orgName)
  await expectDefaultRoot(page)
  await page.goto('/configuracoes/aparencia')
  await chosen(page, 'theme', 'light')
  await expect(code(page)).toHaveValue('#0A6E78')
  await page.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: ADMIN.orgName }).click()
  await expect(root(page)).toHaveAttribute('data-theme', 'dark')

  // Repor padrão preenche o formulário; guardar grava.
  await page.goto('/configuracoes/aparencia')
  await page.getByRole('button', { name: t.reset }).click()
  await chosen(page, 'theme', 'light')
  await chosen(page, 'font_size', 'default')
  await expect(code(page)).toHaveValue('#0A6E78')
  await save(page).click()
  await expect(page.getByTestId('appearance-notice')).toHaveText(t.saved)
  expect(await saved(ADMIN.orgId)).toEqual(DEFAULT)
  await page.reload()
  await expectDefaultRoot(page)
})

test('cor inválida é recusada sem perder as escolhas; corrigida, grava tudo', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/aparencia')
  await choose(page, 'theme', 'dark')
  await choose(page, 'font_size', 'compact')
  await choose(page, 'border_width', 'medium')
  await choose(page, 'radius', 'square')
  await code(page).fill('red')
  await save(page).click()
  await expect(page.getByRole('alert').filter({ hasText: t.errors.invalidAccent })).toBeVisible()
  expect(await saved(ADMIN.orgId)).toEqual(DEFAULT)
  await chosen(page, 'theme', 'dark')
  await chosen(page, 'font_size', 'compact')
  await chosen(page, 'border_width', 'medium')
  await chosen(page, 'radius', 'square')
  await expect(code(page)).toHaveValue('red')

  // Sem "#": o campo completa.
  await code(page).fill('7a1f5c')
  await expect(code(page)).toHaveValue('#7a1f5c')
  await save(page).click()
  await expect(page.getByTestId('appearance-notice')).toHaveText(t.saved)
  expect(await saved(ADMIN.orgId)).toEqual({
    theme: 'dark',
    accent: '#7A1F5C',
    font_size: 'compact',
    border_width: 'medium',
    radius: 'square',
  })
})

test('o ícone do topo troca o tema só neste navegador; painel em portal herda', async ({
  page,
  context,
}) => {
  await login(page, ADMIN.email)
  await expectDefaultRoot(page)
  await toggle(page).click()
  await expect(root(page)).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => rootVar(page, '--pf')).toBe('#4FD1DB')
  expect(await saved(ADMIN.orgId)).toEqual(DEFAULT)
  await page.reload()
  await expect(root(page)).toHaveAttribute('data-theme', 'dark')

  // Já vem do servidor, antes do React: não pisca.
  const html = await (await page.request.get('/')).text()
  expect(html).toContain('"data-theme":"dark"')

  await page.goto('/configuracoes')
  await page.getByTestId('card-identification').getByRole('button').first().click()
  await expect(page.getByTestId('side-panel')).toHaveCSS('background-color', 'rgb(28, 28, 28)')
  await page.keyboard.press('Escape')

  // Na tela de Aparência, avisa que a preferência pessoal vale por cima.
  await page.goto('/configuracoes/aparencia')
  await expect(page.getByTestId('theme-personal')).toHaveText(t.personal.dark)

  await toggle(page).click()
  await expect(root(page)).toHaveAttribute('data-theme', 'light')

  // Cookie com valor estranho é ignorado: vale o tema da clínica.
  await setAppearance(ADMIN.orgId, { theme: 'dark' })
  await context.addCookies([{ name: 'theme_pref', value: 'azul', domain: 'localhost', path: '/' }])
  await page.reload()
  await expect(root(page)).toHaveAttribute('data-theme', 'dark')
})

test('quem não pode editar recebe a aparência da clínica, sem item de menu nem página', async ({
  page,
}) => {
  await setAppearance(PROF.orgId, { theme: 'dark', accent: '#FFFF00' })
  await login(page, PROF.email)
  await expect(root(page)).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => rootVar(page, '--pf')).toBe('#FFFF00')
  await page.goto('/configuracoes/aparencia')
  await expect(save(page)).toHaveCount(0)
  await expect(page.getByTestId('settings-nav-appearance')).toHaveCount(0)
})

test('sair da área logada volta ao padrão, mesmo com o tema escuro', async ({ page }) => {
  await setAppearance(ADMIN.orgId, { theme: 'dark', font_size: 'large' })
  await login(page, ADMIN.email)
  await expect(root(page)).toHaveAttribute('data-theme', 'dark')
  await page
    .getByTestId('sidebar-desktop')
    .getByRole('button', { name: ptPT.header.logout, exact: true })
    .click()
  await expect(page).toHaveURL(/\/login/)
  await expect(page.locator('input[type="password"]')).toBeVisible()
  for (const name of ['data-theme', 'data-fs', 'data-bw', 'data-radius', 'style']) {
    await expect
      .poll(async () => (await root(page).getAttribute(name)) || null, { message: name })
      .toBeNull()
  }
})

for (const width of [834, 390]) {
  test(`em ${width} px, com letra grande e bordas fortes, cabe na tela e dá para tocar`, async ({
    page,
  }) => {
    await setAppearance(ADMIN.orgId, { font_size: 'large', border_width: 'strong' })
    await page.setViewportSize({ width, height: 900 })
    await login(page, ADMIN.email)
    await page.goto('/configuracoes/aparencia')
    await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    const targets = [
      toggle(page),
      save(page),
      page.getByRole('button', { name: t.reset }),
      page.getByTestId('option-theme-dark'),
      page.getByTestId('option-radius-round'),
      page.getByTestId('accent-picker'),
      code(page),
    ]
    for (const target of targets) {
      const box = (await target.boundingBox())!
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual(44)
    }
  })
}
