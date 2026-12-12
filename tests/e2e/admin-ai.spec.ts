// Tela /admin/ia (2.6) contra o Supabase LOCAL, com AI_TRANSPORT=fake. As tabelas
// app.platform_ai_* são globais: só este arquivo grava nelas, e apaga o que gravou.
import { expect, test, type Browser, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import { accept } from './helpers/confirm'
import { db } from './helpers/db'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const ID = 'e2620000-0000-4000-8000-0000000000f1'
const EMAIL = 'plataforma.ia@teste262.local'
const KEY = 'chave-ok-plataforma-segredo-4321'
const CLINIC: TempMember = {
  userId: 'e2620000-0000-4000-8000-000000000001',
  orgId: 'e2620000-0000-4000-8000-00000000000a',
  slug: 'e2e-ia-plataforma',
  orgName: 'IA Plataforma',
  email: 'ia.plataforma@teste262.local',
  password: 'senha-dev-local-123',
  role: 'admin',
}

async function clean() {
  await db(`delete from app.platform_ai_point_defaults where point = 'attendance'`)
  await db(`delete from app.platform_ai_credentials where provider = 'openai'`)
}

test.beforeAll(async () => {
  await clean()
  await createTempMember(CLINIC)
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [CLINIC.orgId],
  )
})

test.afterAll(async () => {
  await clean()
  await removeTempMember(CLINIC)
})

/** O ponto "Atendimento" como a clínica vê, numa sessão à parte. */
async function clinicSees(browser: Browser, testId: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(CLINIC.email)
  await page.locator('input[type="password"]').fill(CLINIC.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(CLINIC.orgName, {
    timeout: 60_000,
  })
  await page.goto('/configuracoes/ia')
  await expect(page.getByTestId('ai-point-attendance').getByTestId(testId)).toBeVisible({
    timeout: 60_000,
  })
  await context.close()
}

async function openScreen(page: Page) {
  await platformLoginWithMfa(page, ID, EMAIL)
  await page.getByTestId('admin-nav-ai').click()
  await expect(page).toHaveURL(/\/admin\/ia$/, { timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: ptBR.adminAi.title })).toBeVisible({
    timeout: 60_000,
  })
}

test('dono grava a chave, testa e define o padrão que a clínica passa a ver', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000)
  await ensurePlatformAdmin(ID, EMAIL)
  await clinicSees(browser, 'ai-point-not-configured')
  await openScreen(page)
  await expect(page.getByTestId('ai-platform-pt-notice')).toBeVisible()

  const openai = page.getByTestId('ai-key-openai')
  await expect(openai.getByTestId('ai-key-country')).toBeVisible()
  await openai.getByTestId('ai-key-input').fill(KEY)
  await openai.getByTestId('ai-key-save').click()
  await expect(openai.getByTestId('ai-key-last4')).toHaveText('••••4321')
  await page.reload()
  await expect(openai.getByTestId('ai-key-last4')).toHaveText('••••4321')
  expect(await page.content()).not.toContain(KEY)

  const [row] = await db<{ api_key_ciphertext: string; key_last4: string }>(
    `select api_key_ciphertext, key_last4 from app.platform_ai_credentials
      where provider = 'openai'`,
  )
  expect(row.key_last4).toBe('4321')
  expect(row.api_key_ciphertext.startsWith('v1.')).toBe(true)
  expect(row.api_key_ciphertext).not.toContain(KEY)
  const [leaked] = await db<{ n: number }>(
    `select count(*)::int as n from app.audit_log where metadata::text like '%' || $1 || '%'`,
    [KEY],
  )
  expect(leaked.n).toBe(0)

  // "Testar" só passa se o servidor decifrar o que gravou.
  await openai.getByTestId('ai-key-test').click()
  await expect(openai.getByTestId('ai-key-tested')).toHaveText(ptBR.adminAi.tested)

  const attendance = page.getByTestId('ai-default-attendance')
  await attendance.getByTestId('ai-default-provider').selectOption('openai')
  await attendance.getByTestId('ai-default-model').fill('modelo-teste')
  await attendance.getByTestId('ai-default-save').click()
  await expect(attendance.getByTestId('ai-default-saved')).toBeVisible()
  expect(
    await db(
      `select provider, model from app.platform_ai_point_defaults where point = 'attendance'`,
    ),
  ).toEqual([{ provider: 'openai', model: 'modelo-teste' }])
  await clinicSees(browser, 'ai-point-platform-ready')

  // Provedor vazio remove o padrão.
  await attendance.getByTestId('ai-default-provider').selectOption('')
  await attendance.getByTestId('ai-default-save').click()
  await accept(page, ptBR.confirmations.aiDefaultRemove.yes)
  await expect
    .poll(() => db(`select 1 from app.platform_ai_point_defaults where point = 'attendance'`))
    .toEqual([])

  await openai.getByTestId('ai-key-delete').click()
  await accept(page, ptBR.confirmations.aiKeyDelete.yes)
  await expect(openai.getByTestId('ai-key-input')).toBeVisible()
  expect(await db(`select 1 from app.platform_ai_credentials where provider = 'openai'`)).toEqual(
    [],
  )

  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    await expect(page.getByTestId('ai-platform-keys-card')).toBeVisible()
    await expect(page.getByTestId('ai-platform-defaults-card')).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width}px`,
    ).toBeLessThanOrEqual(0)
  }
})

test('sem chave no banco e com OPENAI_API_KEY: origem é o arquivo do servidor', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await clean()
  await ensurePlatformAdmin(ID, EMAIL)
  await openScreen(page)
  await expect(page.getByTestId('ai-key-openai').getByTestId('ai-key-env-source')).toContainText(
    ptBR.adminAi.sourceEnv,
  )
})

test('usuário comum recebe 404 em /admin/ia', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('admin.br@teste.local')
  await page.locator('input[type="password"]').fill('senha-dev-local-123')
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 60_000 })
  expect((await page.goto('/admin/ia'))?.status()).toBe(404)
})
