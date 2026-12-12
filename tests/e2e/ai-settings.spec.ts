// Configurações › Inteligência artificial (2.6) contra o Supabase LOCAL, com AI_TRANSPORT=fake
// (playwright.config.ts). Clínicas e pessoas próprias. Não olha o padrão da plataforma: ele é
// global e quem o grava é o admin-ai.spec.ts, em paralelo.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept } from './helpers/confirm'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

// Os testes recriam as mesmas clínicas: um de cada vez.
test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const KEY = 'chave-ok-e2e-segredo-1234'
const BAD_KEY = 'chave-ma-e2e-segredo-9999'
const URL_PATH = '/configuracoes/ia'

const person = (n: number, org: string, slug: string, role = 'admin'): TempMember => ({
  userId: `e2610000-0000-4000-8000-00000000000${n}`,
  orgId: `e2610000-0000-4000-8000-00000000000${org}`,
  slug: `e2e-ia-${slug}`,
  orgName: `IA ${slug}`,
  email: `ia.${n}@teste261.local`,
  password: PASSWORD,
  role,
})
const A = person(1, 'a', 'tela-a')
const B = person(2, 'b', 'tela-b')
const NO_MODULE = person(3, 'c', 'sem-modulo')
// Duas pessoas a mais na clínica A, com perfis próprios.
const VIEWER = person(4, 'a', 'tela-a', 'Só vê IA')
const OUTSIDER = person(5, 'a', 'tela-a', 'Sem IA')

async function removeExtraPeople() {
  await db('delete from auth.users where id = any($1::uuid[])', [[VIEWER.userId, OUTSIDER.userId]])
}

test.beforeEach(async () => {
  await removeExtraPeople()
  for (const member of [A, B, NO_MODULE]) await createTempMember(member)
  // A clínica A nasce com limite de 2 pessoas e o teste cria 3.
  await db('update public.organizations set max_users = 10 where id = $1', [A.orgId])
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     select o, 'ai_agent', true from unnest($1::uuid[]) as o`,
    [[A.orgId, B.orgId]],
  )
  // A pessoa de A também administra B.
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'administrative', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.is_protected`,
    [B.orgId, A.userId],
  )
  for (const [who, permission] of [
    [VIEWER, 'ai_channels.agents_view'],
    [OUTSIDER, 'clinic_settings.profile_view'],
  ] as const) {
    await db(
      `with r as (
         insert into public.roles (organization_id, name) values ($1, $2)
         returning id, organization_id)
       insert into public.role_permissions (role_id, organization_id, permission_key)
       select r.id, r.organization_id, $3 from r`,
      [A.orgId, who.role, permission],
    )
    await addTempPerson(who)
  }
})

test.afterAll(async () => {
  for (const member of [A, B, NO_MODULE]) await removeTempMember(member)
  await removeExtraPeople()
})

async function login(page: Page, who: TempMember) {
  test.setTimeout(120_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // Servidor de desenvolvimento frio: o primeiro carregamento passa de 5 s.
  await expect(page.getByTestId('active-clinic-name')).toHaveText(who.orgName, {
    timeout: 60_000,
  })
}

const keyBlock = (page: Page, provider: string) => page.getByTestId(`ai-key-${provider}`)

async function saveKey(page: Page, provider: string, key: string, baseUrl?: string) {
  const block = keyBlock(page, provider)
  const input = block.getByTestId('ai-key-input')
  const replace = block.getByTestId('ai-key-replace')
  await expect(input.or(replace)).toBeVisible({ timeout: 30_000 })
  if (await replace.isVisible()) await replace.click()
  await input.fill(key)
  if (baseUrl) await block.getByTestId('ai-key-base-url').fill(baseUrl)
  const terms = block.getByTestId('ai-key-terms')
  if (await terms.count()) await terms.check()
  await block.getByTestId('ai-key-save').click()
}

const stored = (orgId: string) =>
  db<{ provider: string; enabled: boolean; api_key_ciphertext: string }>(
    `select c.provider, c.enabled, s.api_key_ciphertext
       from public.ai_credentials c
       join app.ai_credential_secrets s on s.credential_id = c.id
      where c.organization_id = $1 order by c.provider`,
    [orgId],
  )

test('chave: exige o aviso, mostra só o final, testa e recusa endereço interno', async ({
  page,
}) => {
  const t = ptPT.aiSettings
  await login(page, A)
  await page.goto('/configuracoes')
  await page.getByTestId('settings-nav-ai').click()
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible({
    timeout: 60_000,
  })

  const openai = keyBlock(page, 'openai')
  await expect(openai).toContainText('texto provisório')
  await expect(openai.getByTestId('ai-key-country')).toBeVisible()
  await expect(keyBlock(page, 'custom').getByTestId('ai-key-country')).toContainText(
    t.countryUndeclared,
  )

  // Sem aceitar o aviso: recusa e nada gravado.
  await openai.getByTestId('ai-key-input').fill(KEY)
  await openai.getByTestId('ai-key-save').click()
  await expect(openai.getByTestId('ai-key-error')).toHaveText(t.errors.termsRequired)
  expect(await stored(A.orgId)).toEqual([])

  await saveKey(page, 'openai', KEY)
  await expect(openai.getByTestId('ai-key-last4')).toHaveText('••••1234')
  expect(await page.content()).not.toContain(KEY)
  await page.reload()
  await expect(openai.getByTestId('ai-key-last4')).toHaveText('••••1234')
  expect(await page.content()).not.toContain(KEY)
  const [row] = await stored(A.orgId)
  expect(row.api_key_ciphertext.startsWith('v1.')).toBe(true)
  expect(row.api_key_ciphertext).not.toContain(KEY)
  expect(await stored(B.orgId)).toEqual([])

  await openai.getByTestId('ai-key-test').click()
  await expect(openai.getByTestId('ai-key-tested')).toHaveText(t.tested)
  await saveKey(page, 'openai', BAD_KEY)
  await expect(openai.getByTestId('ai-key-last4')).toHaveText('••••9999')
  await openai.getByTestId('ai-key-test').click()
  await expect(openai.getByTestId('ai-key-error')).toHaveText(t.errors.invalidKey)

  await saveKey(page, 'custom', KEY, 'https://127.0.0.1')
  await expect(keyBlock(page, 'custom').getByTestId('ai-key-error')).toHaveText(
    t.errors.invalidBaseUrl,
  )
  expect((await stored(A.orgId)).map((r) => r.provider)).toEqual(['openai'])
})

test('modelo próprio persiste; chave em uso não desliga; no padrão, desliga e exclui', async ({
  page,
}) => {
  await login(page, A)
  await page.goto(URL_PATH)
  await saveKey(page, 'openai', KEY)
  const openai = keyBlock(page, 'openai')
  await expect(openai.getByTestId('ai-key-last4')).toBeVisible()

  // Só os usos do módulo ligado.
  for (const point of ['attendance', 'followup', 'classifier', 'embeddings']) {
    await expect(page.getByTestId(`ai-point-${point}`)).toBeVisible()
  }
  for (const point of ['assistant', 'records']) {
    await expect(page.getByTestId(`ai-point-${point}`)).toHaveCount(0)
  }

  const attendance = page.getByTestId('ai-point-attendance')
  await attendance.getByTestId('ai-point-provider').selectOption('openai')
  await attendance.getByTestId('ai-point-model').fill('modelo-teste')
  await attendance.getByTestId('ai-point-save').click()
  await expect(attendance.getByTestId('ai-point-saved')).toBeVisible()
  await page.reload()
  await expect(attendance.getByTestId('ai-point-provider')).toHaveValue('openai')
  await expect(attendance.getByTestId('ai-point-model')).toHaveValue('modelo-teste')

  // Desligar chave em uso: confirma, e o banco recusa.
  await openai.getByTestId('ai-key-toggle').click()
  await accept(page, ptPT.confirmations.aiKeyOff.yes)
  await expect(openai.getByTestId('ai-key-error')).toHaveText(
    ptPT.aiSettings.errors.credentialInUse,
  )
  expect((await stored(A.orgId))[0].enabled).toBe(true)

  await attendance.getByTestId('ai-point-reset').click()
  await accept(page, ptPT.confirmations.aiPointReset.yes)
  await expect
    .poll(() => db('select 1 from public.ai_point_models where organization_id = $1', [A.orgId]))
    .toEqual([])
  await openai.getByTestId('ai-key-toggle').click()
  await accept(page, ptPT.confirmations.aiKeyOff.yes)
  await expect.poll(async () => (await stored(A.orgId))[0].enabled).toBe(false)

  await openai.getByTestId('ai-key-delete').click()
  expect(await stored(A.orgId)).toHaveLength(1) // só abrir a janela não exclui
  await accept(page, ptPT.confirmations.aiKeyDelete.yes)
  await expect.poll(() => stored(A.orgId)).toEqual([])
  await expect(openai.getByTestId('ai-key-input')).toBeVisible()
})

test('quem só vê agentes não vê chaves nem botões', async ({ page }) => {
  await login(page, VIEWER)
  await page.goto(URL_PATH)
  await expect(page.getByTestId('ai-point-attendance')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('ai-keys-card')).toHaveCount(0)
  for (const id of ['ai-point-save', 'ai-point-reset', 'ai-key-input']) {
    await expect(page.getByTestId(id)).toHaveCount(0)
  }
})

test('sem a permissão: sem item no menu e 404', async ({ page }) => {
  await login(page, OUTSIDER)
  await page.goto('/configuracoes')
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await expect(page.getByTestId('settings-nav-ai')).toHaveCount(0)
  expect((await page.goto(URL_PATH))?.status()).toBe(404)
})

test('clínica sem módulo de IA: sem item no menu e 404', async ({ page }) => {
  await login(page, NO_MODULE)
  await page.goto('/configuracoes')
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await expect(page.getByTestId('settings-nav-ai')).toHaveCount(0)
  expect((await page.goto(URL_PATH))?.status()).toBe(404)
})

async function switchToB(context: BrowserContext) {
  const other = await context.newPage()
  await other.goto('/')
  await other.getByTestId('clinic-switcher').click()
  await other.getByRole('button', { name: B.orgName }).click()
  await expect(other.getByTestId('active-clinic-name')).toHaveText(B.orgName)
  await other.close()
}

test('tela aberta na A depois de trocar para B: recusa e nada gravado', async ({
  page,
  context,
}) => {
  await login(page, A)
  await page.goto(URL_PATH)
  await expect(keyBlock(page, 'openai').getByTestId('ai-key-input')).toBeVisible()
  await switchToB(context)
  await saveKey(page, 'openai', KEY)

  await expect(
    page.getByRole('alert').filter({ hasText: ptPT.aiSettings.errors.clinicChanged }).first(),
  ).toBeVisible()
  expect(await stored(A.orgId)).toEqual([])
  expect(await stored(B.orgId)).toEqual([])
})

test('1440, 834 e 390 px: sem rolagem lateral; no celular os cartões empilham', async ({
  page,
}) => {
  await login(page, A)
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(URL_PATH)
    await expect(page.getByTestId('ai-points-card')).toBeVisible({ timeout: 60_000 })
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width}px`,
    ).toBeLessThanOrEqual(0)
  }
  const keys = (await page.getByTestId('ai-keys-card').boundingBox())!
  const points = (await page.getByTestId('ai-points-card').boundingBox())!
  expect(points.y).toBeGreaterThanOrEqual(keys.y + keys.height)
})
