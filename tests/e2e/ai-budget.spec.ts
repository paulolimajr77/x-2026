// Medidor e cota da IA (2.7) contra o Supabase LOCAL, com AI_TRANSPORT=fake: o modelo falso responde
// "Resposta de teste." com 1.000 tokens de entrada e 500 de saída; chave com "-401" é recusada na
// chamada. A US$ 2,50 / US$ 5,00 por milhão, cada resposta custa US$ 0,0050.
import { createCipheriv, randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { db } from './helpers/db'
import { waitForOutbox } from './helpers/outbox'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

// O preço cadastrado no primeiro teste vale para os seguintes.
test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const PLATFORM_ID = 'e2700000-0000-4000-8000-0000000000f1'
const PLATFORM_EMAIL = 'plataforma.cota@teste270.local'
const REPLY = 'Resposta de teste.'
const EXHAUSTED = /cota de IA do mês esgotada/i
const PROVIDERS = '/ia/provedores'
const BAD_LABEL = 'Chave que falha'
// A mesma chave FALSA do playwright.config.ts, escrita pelo texto (32 bytes).
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!')

/** Mesmo formato de lib/crypto/aes-gcm.ts, que não pode ser importado fora do Next (server-only). */
function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

const person = (n: number, org: string, name: string, role = 'admin'): TempMember => ({
  userId: `e2700000-0000-4000-8000-00000000000${n}`,
  orgId: `e2700000-0000-4000-8000-00000000000${org}`,
  slug: `e2e-ia-cota-${org}`,
  orgName: name,
  email: `ia.cota.${n}@teste270.local`,
  password: PASSWORD,
  role,
})
// A: clínica do Brasil (R$), cota de US$ 0,01. B: de Portugal (€), com chave própria que falha.
const A = person(1, 'a', 'IA Cota A')
const B = person(2, 'b', 'IA Cota B')
const VIEWER = person(3, 'a', 'IA Cota A', 'Só vê IA')

/** Módulo ligado, cota e IA incluída (openai/modelo-a) já configurada. */
async function seedClinic(member: TempMember, cents: number) {
  await createTempMember(member)
  await db('update public.organizations set ai_monthly_allowance_cents = $2 where id = $1', [
    member.orgId,
    cents,
  ])
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [member.orgId],
  )
  const credential = `${member.orgId.slice(0, -2)}e${member.orgId.slice(-1)}`
  await db(
    `insert into app.org_platform_ai_credentials
       (id, organization_id, provider, label, api_key_ciphertext, key_last4, models_available,
        validated_at)
     values ($1, $2, 'openai', 'Incluída', $3, 'plat', array['modelo-a'], now())`,
    [
      credential,
      member.orgId,
      encrypt('chave-ok-incluida', `ai:included:${member.orgId}:${credential}`),
    ],
  )
  await db(
    `insert into app.org_platform_ai_choices (organization_id, credential_id, model)
     values ($1, $2, 'modelo-a')`,
    [member.orgId, credential],
  )
}

/** Chave própria que o provedor recusa na chamada, padrão da clínica e "minhas chaves primeiro". */
async function seedFailingOwnKey(orgId: string) {
  const [key] = await db<{ credential_id: string }>(
    `with c as (
       insert into public.ai_credentials
         (organization_id, provider, label, key_last4, terms_ack_at, models_available, validated_at)
       values ($1, 'openai', $2, '-401', now(), array['modelo-a'], now()) returning id)
     insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
     select c.id, $1, $3 from c
     returning credential_id`,
    [orgId, BAD_LABEL, encrypt('chave-ok-401', `ai:org:${orgId}:openai`)],
  )
  await db(
    `insert into public.ai_org_model_default (organization_id, credential_id, model)
     values ($1, $2, 'modelo-a')`,
    [orgId, key.credential_id],
  )
  await db('update public.organizations set ai_own_keys_first = true where id = $1', [orgId])
}

test.beforeAll(async () => {
  await db('delete from auth.users where id = $1', [VIEWER.userId])
  await seedClinic(A, 1)
  await db(
    `update public.organizations set country = 'BR', currency = 'BRL', locale = 'pt-BR',
       timezone = 'America/Sao_Paulo', max_users = 10 where id = $1`,
    [A.orgId],
  )
  await db(
    `with r as (
       insert into public.roles (organization_id, name) values ($1, $2)
       returning id, organization_id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, r.organization_id, 'ai_channels.agents_view' from r`,
    [A.orgId, VIEWER.role],
  )
  await addTempPerson(VIEWER)
  await seedClinic(B, 100)
  await seedFailingOwnKey(B.orgId)
})

test.afterAll(async () => {
  await db('delete from auth.users where id = $1', [VIEWER.userId])
  for (const member of [A, B]) await removeTempMember(member)
})

async function login(page: Page, who: TempMember) {
  test.setTimeout(180_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(who.orgName, {
    timeout: 60_000,
  })
  await page.goto(PROVIDERS)
  await expect(page.getByTestId('ai-included-card')).toBeVisible({ timeout: 60_000 })
}

const usageOf = (orgId: string) =>
  db<{ source: string; status: string; error_code: string | null; cost_micros: number | null }>(
    `select source, status, error_code, cost_micros::int as cost_micros
       from public.ai_usage where organization_id = $1 order by occurred_at`,
    [orgId],
  )

test('a plataforma cadastra o preço do modelo', async ({ page }) => {
  test.setTimeout(180_000)
  await ensurePlatformAdmin(PLATFORM_ID, PLATFORM_EMAIL)
  await platformLoginWithMfa(page, PLATFORM_ID, PLATFORM_EMAIL)
  await page.goto('/admin/ia')

  const prices = page.getByTestId('ai-prices')
  // O cartão do preço manual vem recolhido.
  await prices.locator('summary').first().click()
  await prices.locator('[name="provider"]').selectOption('openai')
  await prices.locator('[name="model"]').fill('modelo-a')
  await prices.locator('[name="input"]').fill('2,50')
  await prices.locator('[name="output"]').fill('5,00')
  await prices.getByTestId('ai-price-save').click()

  await expect(prices.getByTestId('ai-price-row').filter({ hasText: 'modelo-a' })).toContainText(
    'openai',
    { ignoreCase: true },
  )
  await expect
    .poll(() =>
      db(
        `select input_micros_per_mtok::int as input, output_micros_per_mtok::int as output,
           cached_input_micros_per_mtok as cached
           from app.ai_model_prices where provider = 'openai' and model = 'modelo-a'`,
      ),
    )
    .toEqual([{ input: 2_500_000, output: 5_000_000, cached: null }])
})

test('resposta de teste, consumo e cota esgotada, sempre em US$', async ({ page }) => {
  await login(page, A)
  const card = page.getByTestId('ai-included-card')
  const result = page.getByTestId('ai-test-result')

  await page.getByTestId('ai-test-reply').click()
  await expect(result).toContainText(REPLY, { timeout: 60_000 })
  await expect(page.getByTestId('ai-usage')).toContainText('Usado este mês')
  await expect(page.getByTestId('ai-usage')).toContainText('US$')
  expect(await usageOf(A.orgId)).toEqual([
    { source: 'included', status: 'ok', error_code: null, cost_micros: 5000 },
  ])

  await page.getByTestId('ai-test-reply').click()
  await expect(result).toContainText(EXHAUSTED, { timeout: 60_000 })
  expect((await usageOf(A.orgId)).slice(1)).toMatchObject([
    { source: 'included', status: 'blocked', error_code: 'budget_exhausted' },
  ])

  await expect(card).toContainText('US$ 0,01')
  await expect(card).not.toContainText(/€|R\$/)
})

test('quem só vê agentes vê a cota, sem o gasto e sem o botão', async ({ page }) => {
  await login(page, VIEWER)
  const card = page.getByTestId('ai-included-card')
  await expect(card).toContainText('US$ 0,01')
  await expect(card).not.toContainText('Usado este mês')
  await expect(page.getByTestId('ai-test-reply')).toHaveCount(0)
})

test('chave própria recusada: responde a IA incluída, avisa na tela e por e-mail', async ({
  page,
}) => {
  await login(page, B)
  await expect(page.getByTestId('ai-fallback-notice')).toHaveCount(0)

  await page.getByTestId('ai-test-reply').click()
  await expect(page.getByTestId('ai-test-result')).toContainText(REPLY, { timeout: 60_000 })
  await page.reload()
  await expect(page.getByTestId('ai-fallback-notice')).toContainText(BAD_LABEL, { timeout: 60_000 })
  await expect(page.getByTestId('ai-included-card')).not.toContainText(/€|R\$/)

  expect((await usageOf(B.orgId)).map((r) => [r.source, r.status])).toEqual([
    ['own', 'error'],
    ['included', 'ok'],
  ])
  const [mail] = await waitForOutbox(B.email, 1)
  expect(mail.text).toContain(`A sua chave de IA ${BAD_LABEL} falhou`)
  expect(mail.text).not.toContain('chave-ok-401')
  // A outra clínica não recebe nada desta.
  expect((await usageOf(A.orgId)).every((r) => r.source === 'included')).toBe(true)
})
