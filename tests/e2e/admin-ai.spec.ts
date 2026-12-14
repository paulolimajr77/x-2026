// IA incluída no /admin (2.6c) contra o Supabase LOCAL, com AI_TRANSPORT=fake: a chave é nossa,
// uma por clínica; a clínica vê provedor, modelo e cota, nunca a chave.
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept } from './helpers/confirm'
import { db } from './helpers/db'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { addTempPerson } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const ID = 'e2620000-0000-4000-8000-0000000000f1'
const EMAIL = 'plataforma.ia@teste262.local'
const KEY = 'chave-ok-plataforma-segredo-4321'
const KEY_2 = 'chave-ok-plataforma-segredo-8765'
const LABEL = 'Segredo da plataforma'
const PASSWORD = 'senha-dev-local-123'
const CLINIC_NAME = 'IA Incluída E2E'
const INVITED = 'convidado.ia@teste262.local'
const CLINIC_ADMIN = {
  userId: 'e2620000-0000-4000-8000-000000000001',
  email: 'ia.plataforma@teste262.local',
  password: PASSWORD,
  role: 'admin',
}
const t = ptBR.aiSettings

async function clean() {
  await db('delete from public.organizations where name = $1', [CLINIC_NAME])
  await db('delete from auth.users where email = any($1::text[])', [[INVITED, CLINIC_ADMIN.email]])
}

// Desde a 2.7 a IA incluída só aceita modelo com preço cadastrado.
const price = () =>
  db(
    `insert into app.ai_model_prices (provider, model, input_micros_per_mtok, output_micros_per_mtok)
     values ('openai', 'modelo-a', 2500000, 5000000) on conflict do nothing`,
  )

test.beforeAll(async () => {
  await clean()
  await price()
})
test.afterAll(clean)

const platformKeys = (orgId: string) =>
  db<{ label: string; key_last4: string; api_key_ciphertext: string; validated: boolean }>(
    `select label, key_last4, api_key_ciphertext, validated_at is not null as validated
       from app.org_platform_ai_credentials where organization_id = $1 order by label`,
    [orgId],
  )

async function noSideScroll(page: Page, label: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    label,
  ).toBeLessThanOrEqual(0)
}

test('dono cria a clínica com IA incluída; a clínica vê o plano e nunca a chave', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000)
  await ensurePlatformAdmin(ID, EMAIL)
  await platformLoginWithMfa(page, ID, EMAIL)

  await page.goto('/admin/clinics')
  await page.getByRole('button', { name: ptBR.admin.list.newClinic }).click()
  const panel = page.getByRole('dialog')
  await panel.getByLabel(ptBR.admin.form.name).fill(CLINIC_NAME)
  await panel.getByLabel(ptBR.admin.form.adminEmail).fill(INVITED)
  await panel.getByRole('checkbox', { name: ptBR.admin.modulesNames.ai_agent }).check()
  const block = panel.getByTestId('new-clinic-ai-key')
  await block.locator('[name="aiKeyProvider"]').selectOption('openai')
  await block.locator('[name="aiKeyLabel"]').fill(LABEL)
  await block.locator('[name="aiKeySecret"]').fill(KEY)
  await block.getByTestId('new-clinic-ai-test').click()
  await block.locator('[name="aiKeyModel"]').selectOption('modelo-a')
  await panel.getByLabel(ptBR.admin.detail.aiAllowance).fill('5')
  // "Testar" não grava nada.
  expect(
    await db('select 1 from app.org_platform_ai_credentials where label = $1', [LABEL]),
  ).toEqual([])
  await panel.getByRole('button', { name: ptBR.admin.form.create }).click()

  await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}$/, { timeout: 60_000 })
  await expect(page.getByTestId('admin-error')).toHaveCount(0)
  const orgId = page.url().split('/').pop()!
  const ficha = `/admin/clinics/${orgId}`

  const [row] = await platformKeys(orgId)
  expect(row).toMatchObject({ label: LABEL, key_last4: '4321', validated: true })
  expect(row.api_key_ciphertext.startsWith('v1.')).toBe(true)
  expect(row.api_key_ciphertext).not.toContain(KEY)
  const [leaked] = await db<{ n: number }>(
    `select count(*)::int as n from app.audit_log where metadata::text like '%' || $1 || '%'`,
    [KEY],
  )
  expect(leaked.n).toBe(0)

  // A ficha abre em "Visão geral"; a IA incluída tem aba própria (desenho B4IaAdmin).
  const tabs = page.getByRole('tablist', { name: ptBR.admin.detail.tabsLabel })
  await expect(tabs.getByRole('tab')).toHaveText([
    ptBR.admin.detail.tab_overview,
    ptBR.admin.detail.tab_members,
    ptBR.admin.detail.tab_ai,
  ])
  const included = page.getByTestId('ai-included')
  await expect(included).toBeHidden()
  await page.getByTestId('clinic-tab-ai').click()
  await expect(included).toBeVisible()
  const card = included.getByTestId(`ai-key-${LABEL}`)
  await expect(card.getByTestId('ai-key-last4')).toContainText('••••4321')
  await expect(card.getByTestId('ai-key-state')).toHaveText(t.keysPage.state.ok)
  expect(await page.content()).not.toContain(KEY)

  // Lista do /admin › IA.
  await page.getByTestId('admin-nav-ai').click()
  await expect(page).toHaveURL(/\/admin\/ia$/, { timeout: 60_000 })
  const line = page.getByTestId('ai-clinics-table').getByRole('row').filter({
    hasText: CLINIC_NAME,
  })
  await expect(line).toContainText('modelo-a')
  await expect(line).toContainText(ptBR.adminAi.list.ok)
  expect(await page.content()).not.toContain(KEY)

  // A clínica: provedor, modelo e cota; nem a chave, nem o final, nem o nome dela.
  await addTempPerson({ ...CLINIC_ADMIN, orgId })
  const context = await browser.newContext()
  const clinic = await context.newPage()
  await clinic.goto('/login')
  await clinic.locator('input[type="email"]').fill(CLINIC_ADMIN.email)
  await clinic.locator('input[type="password"]').fill(PASSWORD)
  await clinic.locator('button[type="submit"]').first().click()
  await expect(clinic.getByTestId('active-clinic-name')).toHaveText(CLINIC_NAME, {
    timeout: 60_000,
  })
  await clinic.goto('/ia/provedores')
  const plan = clinic.getByTestId('ai-included-card')
  await expect(plan).toContainText(ptPT.aiSettings.included.title, { timeout: 60_000 })
  await expect(plan).toContainText('modelo-a')
  await expect(plan).toContainText('US$ 5,00')
  for (const path of ['/ia/provedores', '/ia/chaves']) {
    await clinic.goto(path)
    await expect(clinic.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 })
    const html = await clinic.content()
    for (const secret of [KEY, '••••4321', LABEL]) expect(html, path).not.toContain(secret)
  }
  for (const path of ['/admin/ia', ficha]) {
    expect((await clinic.goto(path))?.status(), path).toBe(404)
  }
  await context.close()

  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/admin/ia', ficha]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 })
      await noSideScroll(page, `${path} ${width}px`)
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // Na ficha: segunda chave; a do padrão não se exclui nem se desativa.
  // ?aba=ai abre direto na IA incluída.
  await page.goto(`${ficha}?aba=ai`)
  await included.getByTestId('ai-key-add').click()
  const add = page.getByTestId('side-panel')
  await add.getByTestId('ai-key-label').fill('Segunda')
  await add.getByTestId('ai-key-input').fill(KEY_2)
  await add.getByRole('button', { name: t.keysPage.saveAndTest }).click()
  await expect(included.getByTestId('ai-key-Segunda').getByTestId('ai-key-tested')).toHaveText(
    t.tested,
  )
  expect(await page.content()).not.toContain(KEY_2)

  await expect(card.getByTestId('ai-key-delete')).toBeDisabled()
  await expect(card).toContainText(t.keysPage.inUse)
  await card.getByTestId('ai-key-toggle').click()
  await accept(page, ptBR.confirmations.aiCredentialOff.yes)
  await expect(card.getByTestId('ai-key-error')).toContainText(t.errors.credentialInUse)

  const defaults = included.getByTestId('ai-included-default')
  await defaults.getByTestId('ai-default-key').selectOption('')
  await defaults.getByTestId('ai-default-save').click()
  await accept(page, ptBR.confirmations.aiIncludedDefaultRemove.yes)
  await expect(card.getByTestId('ai-key-delete')).toBeEnabled()
  await card.getByTestId('ai-key-delete').click()
  expect(await platformKeys(orgId)).toHaveLength(2) // só abrir a janela não exclui
  await accept(page, ptBR.confirmations.aiCredentialDelete.yes)
  await expect
    .poll(async () => (await platformKeys(orgId)).map((r) => r.label))
    .toEqual(['Segunda'])
})

test('usuário comum recebe 404 em /admin/ia', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('admin.br@teste.local')
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 60_000 })
  expect((await page.goto('/admin/ia'))?.status()).toBe(404)
})
