// Catálogo de modelos com preço automático (2.7p) nas telas, contra o Supabase LOCAL, com
// AI_TRANSPORT=fake. O catálogo é global: este arquivo semeia SÓ openrouter e anthropic, que nenhum
// outro spec usa (eles escolhem 'modelo-a'/'modelo-b' em openai, google e custom, e um catálogo
// desses provedores esconderia os modelos falsos da chave), e apaga as linhas no fim.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { translateModelsDev } from '../../lib/ai/catalog-sync/models-dev'
import { translateOpenRouter, type CatalogRow } from '../../lib/ai/catalog-sync/openrouter'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import modelsDev from '../fixtures/ai-catalog/models-dev.json' with { type: 'json' }
import openRouter from '../fixtures/ai-catalog/openrouter.json' with { type: 'json' }
import { db } from './helpers/db'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

// Um de cada vez (mesma clínica e mesmo admin da plataforma), sem pular os seguintes numa falha.
test.describe.configure({ mode: 'default' })

const PASSWORD = 'senha-dev-local-123'
const PLATFORM_ID = 'e2710000-0000-4000-8000-0000000000f1'
const PLATFORM_EMAIL = 'plataforma.catalogo@teste271.local'
const PROVIDERS = '/ia/provedores'
const MANUAL_ONLY = 'e2e-sem-catalogo'
const A: TempMember = {
  userId: 'e2710000-0000-4000-8000-000000000001',
  orgId: 'e2710000-0000-4000-8000-00000000000a',
  slug: 'e2e-ia-catalogo',
  orgName: 'IA Catálogo E2E',
  email: 'ia.catalogo@teste271.local',
  password: PASSWORD,
  role: 'admin',
}

const extra = (id: string, name: string, prompt: string, completion: string) => ({
  id,
  name,
  pricing: { prompt, completion },
  supported_parameters: ['tools'],
})
// Da fixture: Luna (com ferramentas), Llama :free (sem) e Auto Router (sem preço). A mais: uma
// variante ":batch" mais barata e um modelo mais caro que a Luna.
const openRouterRows = translateOpenRouter([
  ...openRouter.data,
  extra('openai/gpt-6-luna:batch', 'OpenAI: GPT-6 Luna (batch)', '0.00000005', '0.00000025'),
  extra('anthropic/claude-e2e', 'Anthropic: Claude E2E', '0.000003', '0.000015'),
])
const anthropicRows = translateModelsDev(modelsDev).filter((r) => r.provider === 'anthropic')

async function clean() {
  await removeTempMember(A)
  await db(
    `delete from app.ai_model_catalog c using jsonb_to_recordset($1::jsonb) as r(
       provider text, model_id text)
     where c.provider = r.provider and c.model_id = r.model_id`,
    [JSON.stringify([...openRouterRows, ...anthropicRows])],
  )
  await db(
    `delete from app.ai_model_prices where provider = 'anthropic' and model = any($1::text[])`,
    [[MANUAL_ONLY, ...anthropicRows.map((r) => r.model_id)]],
  )
}

const apply = (source: 'openrouter' | 'models.dev', rows: CatalogRow[]) =>
  db(`select public.ai_catalog_apply($1, $2::jsonb, '{}')`, [source, JSON.stringify(rows)])

/** Chave própria cadastrada direto no banco: nunca testada (salvo `models`), cifrado falso. */
const ownKey = (provider: string, label: string, models: string[] = []) =>
  db(
    `with c as (
       insert into public.ai_credentials
         (organization_id, provider, label, key_last4, terms_ack_at, models_available)
       values ($1, $2, $3, 'aaaa', now(), $4) returning id)
     insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
     select c.id, $1, 'v1.aaa.bbb.ccc' from c`,
    [A.orgId, provider, label, models],
  )

test.beforeAll(async () => {
  await clean()
  await apply('openrouter', openRouterRows)
  await apply('models.dev', anthropicRows)
  await createTempMember(A)
  await db(
    `update public.organizations set country = 'BR', currency = 'BRL', locale = 'pt-BR',
       timezone = 'America/Sao_Paulo' where id = $1`,
    [A.orgId],
  )
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [A.orgId],
  )
  await ownKey('anthropic', 'Anthropic sem teste')
  await ownKey('openrouter', 'Roteador sem teste')
  await ownKey('deepseek', 'Sem catálogo', ['modelo-a'])
})

test.afterAll(clean)

async function openProviders(page: Page) {
  test.setTimeout(180_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(A.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(A.orgName, { timeout: 60_000 })
  await page.goto(PROVIDERS)
  await expect(page.getByTestId('ai-default-card')).toBeVisible({ timeout: 60_000 })
}

/** Escolhe a chave no modelo padrão e abre a lista de modelos. */
async function openPicker(page: Page, scope: Locator, keyLabel: string) {
  await scope.getByTestId('ai-default-key').selectOption({ label: keyLabel })
  await scope.getByTestId('ai-default-model').click()
  return page.getByRole('listbox')
}

async function noSideScroll(page: Page, label: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    label,
  ).toBeLessThanOrEqual(0)
}

test('chave nunca testada já mostra o catálogo com nome, preços e ferramentas', async ({
  page,
}) => {
  await openProviders(page)
  const card = page.getByTestId('ai-default-card')
  const options = (await openPicker(page, card, 'Anthropic sem teste')).getByRole('option')

  await expect(options).toHaveCount(1)
  for (const text of ['Claude Haiku 5.5', 'US$ 0,10', 'US$ 0,50', 'ferramentas']) {
    await expect(options.first()).toContainText(text)
  }

  // Provedor sem catálogo continua com a lista da chave.
  await page.keyboard.press('Escape')
  await expect((await openPicker(page, card, 'Sem catálogo')).getByRole('option')).toHaveText([
    'modelo-a',
  ])
})

test('lista do catálogo: filtro, ordem por preço, busca, contagem e 1440/390 px', async ({
  page,
}) => {
  await openProviders(page)
  const card = page.getByTestId('ai-default-card')

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    const list = await openPicker(page, card, 'Roteador sem teste')
    const options = list.getByRole('option')
    // Sem ":batch" e sem modelo sem ferramentas; do mais barato ao sem preço.
    await expect(options).toContainText(['GPT-6 Luna', 'Claude E2E', 'Auto Router'])
    await expect(options).toHaveCount(3)
    await expect(options.nth(1)).toContainText('US$ 3,00')
    await expect(options.nth(1)).toContainText('US$ 15,00')
    await expect(options.nth(2)).toContainText('sem preço')
    await expect(list.locator('..')).toContainText(/\b3\b[^.]*catálogo/i)

    const search = page.getByRole('searchbox', { name: ptBR.aiSettings.picker.search })
    await search.fill('GPT-6 Luna')
    await expect(options).toHaveCount(1)
    await search.fill('openai/gpt-6')
    await expect(options).toHaveCount(1)
    await noSideScroll(page, `${PROVIDERS} ${width}px`)
    await options.first().click()
    await expect(card.getByTestId('ai-default-model')).toContainText(/luna/i)
    await noSideScroll(page, `${PROVIDERS} ${width}px depois de escolher`)
  }
})

test('IA incluída: modelo do catálogo salvo como padrão sem ninguém digitar preço', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await ensurePlatformAdmin(PLATFORM_ID, PLATFORM_EMAIL)
  await platformLoginWithMfa(page, PLATFORM_ID, PLATFORM_EMAIL)
  await page.goto(`/admin/clinics/${A.orgId}?aba=ai`)

  const included = page.getByTestId('ai-included')
  await included.getByTestId('ai-key-add').click()
  const add = page.getByTestId('side-panel')
  await add.getByTestId('ai-key-provider').selectOption('openrouter')
  await add.getByTestId('ai-key-label').fill('Incluída')
  await add.getByTestId('ai-key-input').fill('chave-ok-catalogo-1234')
  await add.getByRole('button', { name: ptBR.aiSettings.keysPage.saveAndTest }).click()
  await expect(included.getByTestId('ai-key-Incluída').getByTestId('ai-key-tested')).toBeVisible()

  const defaults = included.getByTestId('ai-included-default')
  const list = await openPicker(page, defaults, 'Incluída')
  const luna = list.getByRole('option').filter({ hasText: 'GPT-6 Luna' })
  await expect(luna).toHaveCount(1)
  await luna.click()
  await defaults.getByTestId('ai-default-save').click()

  await expect
    .poll(() =>
      db(
        `select model from app.org_platform_ai_choices
          where organization_id = $1 and point is null`,
        [A.orgId],
      ),
    )
    .toEqual([{ model: 'openai/gpt-6-luna' }])
  expect(await db(`select 1 from app.ai_model_prices where model = 'openai/gpt-6-luna'`)).toEqual(
    [],
  )
})

test('/admin/ia: preço manual recolhido, com o preço do catálogo ao lado e a data', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await db(
    `insert into app.ai_model_prices (provider, model, input_micros_per_mtok, output_micros_per_mtok)
     values ('anthropic', 'claude-haiku-5-5', 7000000, 9000000),
            ('anthropic', $1, 7000000, 9000000)`,
    [MANUAL_ONLY],
  )
  await ensurePlatformAdmin(PLATFORM_ID, PLATFORM_EMAIL)
  await platformLoginWithMfa(page, PLATFORM_ID, PLATFORM_EMAIL)
  await page.goto('/admin/ia')

  const card = page.getByTestId('ai-prices')
  await expect(card.getByText('Preço manual (substitui o do catálogo)')).toBeVisible({
    timeout: 60_000,
  })
  await expect(card).toContainText('Para que serve')
  await expect(card.getByTestId('ai-price-save')).toBeHidden()
  await expect(card.getByTestId('ai-price-row').first()).toBeHidden()
  // Nada na tela manda cadastrar preço para a IA funcionar.
  await expect(page.locator('body')).not.toContainText(
    /sem preço não (pode|funciona)|até a plataforma cadastrar|cadastr[ea] o preço/i,
  )

  await card.locator('summary').first().click()
  await expect(card.getByTestId('ai-price-save')).toBeVisible()
  await expect(card).toContainText(/catálogo[^\d]{0,80}\d{2}\/\d{2}\/\d{4}/i)

  const row = (model: string) => card.getByTestId('ai-price-row').filter({ hasText: model })
  const catalogCells = (model: string) => row(model).locator('td[data-label*="atálogo"]')
  await expect(row('claude-haiku-5-5')).toContainText('US$ 7,00')
  await expect(row('claude-haiku-5-5')).toContainText('US$ 0,10')
  await expect(row('claude-haiku-5-5')).toContainText('US$ 0,50')
  await expect(catalogCells(MANUAL_ONLY).first()).toContainText('—')
  for (const text of await catalogCells(MANUAL_ONLY).allTextContents()) expect(text).toContain('—')

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await noSideScroll(page, `/admin/ia ${width}px`)
  }
})
