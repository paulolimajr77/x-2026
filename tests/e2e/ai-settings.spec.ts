// Inteligência › Provedores de IA e Chaves de acesso (2.6c) contra o Supabase LOCAL, com
// AI_TRANSPORT=fake (playwright.config.ts). Clínicas e pessoas próprias.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { seedAiKey } from './helpers/ai-key'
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
const KEY_2 = 'chave-ok-e2e-segredo-5678'
const BAD_KEY = 'chave-ma-e2e-segredo-9999'
const PROVIDERS = '/ia/provedores'
const KEYS = '/ia/chaves'
const t = ptPT.aiSettings
const c = ptPT.confirmations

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
  test.setTimeout(180_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // Servidor de desenvolvimento frio: o primeiro carregamento passa de 5 s.
  await expect(page.getByTestId('active-clinic-name')).toHaveText(who.orgName, {
    timeout: 60_000,
  })
}

const card = (page: Page, label: string) => page.getByTestId(`ai-key-${label}`)

/** O painel "Adicionar credencial" preenchido e enviado. */
async function addKey(
  page: Page,
  key: { provider: string; label: string; secret: string; baseUrl?: string; terms?: boolean },
) {
  await page.getByTestId('ai-key-add').click()
  const panel = page.getByTestId('side-panel')
  await panel.getByTestId('ai-key-provider').selectOption(key.provider)
  await panel.getByTestId('ai-key-label').fill(key.label)
  if (key.baseUrl) await panel.getByTestId('ai-key-base-url').fill(key.baseUrl)
  await panel.getByTestId('ai-key-input').fill(key.secret)
  if (key.terms !== false) await panel.getByTestId('ai-key-terms').check()
  await panel.getByRole('button', { name: t.keysPage.saveAndTest }).click()
  return panel
}

async function pickModel(page: Page, trigger: ReturnType<Page['getByTestId']>, model: string) {
  await trigger.click()
  await page.getByRole('option', { name: model, exact: true }).click()
}

const stored = (orgId: string) =>
  db<{ label: string; enabled: boolean; api_key_ciphertext: string }>(
    `select c.label, c.enabled, s.api_key_ciphertext
       from public.ai_credentials c
       join app.ai_credential_secrets s on s.credential_id = c.id
      where c.organization_id = $1 order by c.label`,
    [orgId],
  )

const choices = (orgId: string) =>
  db<{ use: string; label: string; model: string }>(
    `select x.use, c.label, x.model from (
       select organization_id, 'default' as use, credential_id, model
         from public.ai_org_model_default
       union all
       select organization_id, point, credential_id, model from public.ai_point_models) x
     join public.ai_credentials c on c.id = x.credential_id
    where x.organization_id = $1 order by x.use`,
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

test('chaves: exige o aviso, mostra só o final, testa e recusa endereço interno', async ({
  page,
}) => {
  await login(page, A)
  await page.getByTestId('nav-aiKeys').click()
  await expect(page.getByRole('heading', { level: 1, name: t.keysPage.title })).toBeVisible({
    timeout: 60_000,
  })

  // Sem aceitar o contrato: recusa e nada gravado.
  const panel = await addKey(page, {
    provider: 'openai',
    label: 'Principal',
    secret: KEY,
    terms: false,
  })
  await expect(panel).toContainText('texto provisório')
  await expect(panel.getByTestId('ai-key-error')).toHaveText(t.errors.termsRequired)
  expect(await stored(A.orgId)).toEqual([])
  await panel.getByTestId('ai-key-terms').check()
  await panel.getByRole('button', { name: t.keysPage.saveAndTest }).click()

  const main = card(page, 'Principal')
  await expect(main.getByTestId('ai-key-last4')).toContainText('••••1234')
  await expect(main.getByTestId('ai-key-state')).toHaveText(t.keysPage.state.ok)
  await expect(main.getByTestId('ai-key-country')).toBeVisible()
  expect(await page.content()).not.toContain(KEY)
  await page.reload()
  await expect(main.getByTestId('ai-key-last4')).toContainText('••••1234')
  expect(await page.content()).not.toContain(KEY)
  const [row] = await stored(A.orgId)
  expect(row.api_key_ciphertext.startsWith('v1.')).toBe(true)
  expect(row.api_key_ciphertext).not.toContain(KEY)
  expect(await stored(B.orgId)).toEqual([])
  const [leaked] = await db<{ n: number }>(
    `select count(*)::int as n from app.audit_log where metadata::text like '%' || $1 || '%'`,
    [KEY],
  )
  expect(leaked.n).toBe(0)

  await main.getByTestId('ai-key-test').click()
  await expect(main.getByTestId('ai-key-tested')).toHaveText(t.tested)

  // Chave recusada pelo provedor: fica guardada e marcada, sem a chave na tela.
  await addKey(page, { provider: 'google', label: 'Ruim', secret: BAD_KEY })
  const bad = card(page, 'Ruim')
  await expect(bad.getByTestId('ai-key-state')).toHaveText(t.keysPage.state.invalid_key)
  await expect(bad.getByTestId('ai-key-error')).toHaveText(t.errors.invalidKey)
  expect(await page.content()).not.toContain(BAD_KEY)

  const internal = await addKey(page, {
    provider: 'custom',
    label: 'Interna',
    secret: KEY,
    baseUrl: 'https://127.0.0.1',
  })
  await expect(internal).toContainText(t.countryUndeclared)
  await expect(internal.getByTestId('ai-key-error')).toHaveText(t.errors.invalidBaseUrl)
  expect((await stored(A.orgId)).map((r) => r.label)).toEqual(['Principal', 'Ruim'])
})

test('duas chaves, padrão pela lista, troca de um uso; chave em uso não desliga nem exclui', async ({
  page,
  context,
}) => {
  await login(page, A)
  await page.goto(KEYS)
  await addKey(page, { provider: 'openai', label: 'Principal', secret: KEY })
  await expect(card(page, 'Principal').getByTestId('ai-key-tested')).toBeVisible()
  await addKey(page, { provider: 'google', label: 'Reserva', secret: KEY_2 })
  await expect(card(page, 'Reserva').getByTestId('ai-key-tested')).toBeVisible()

  await page.goto(PROVIDERS)
  const defaults = page.getByTestId('ai-default-card')
  await defaults.getByTestId('ai-default-key').selectOption({ label: 'Principal' })
  await pickModel(page, defaults.getByTestId('ai-default-model'), 'modelo-a')
  await defaults.getByTestId('ai-default-save').click()
  await expect
    .poll(() => choices(A.orgId))
    .toEqual([{ use: 'default', label: 'Principal', model: 'modelo-a' }])

  // "Reserva" ainda não está em uso: a tela de chaves aberta agora oferece Eliminar.
  const stale = await context.newPage()
  await stale.goto(KEYS)
  const spare = card(stale, 'Reserva')
  await expect(spare.getByTestId('ai-key-delete')).toBeEnabled({ timeout: 60_000 })

  const attend = page.getByTestId('ai-group-attend')
  await attend.getByTestId('ai-advanced-attend').click()
  const turn = attend.getByTestId('ai-point-agent_turn')
  await turn.getByTestId('ai-point-key').selectOption({ label: 'Reserva' })
  await pickModel(page, turn.getByTestId('ai-point-model'), 'modelo-b')
  await attend.getByTestId('ai-point-save').click()
  await expect
    .poll(() => choices(A.orgId))
    .toEqual([
      { use: 'agent_turn', label: 'Reserva', model: 'modelo-b' },
      { use: 'default', label: 'Principal', model: 'modelo-a' },
    ])
  await page.reload()
  await attend.getByTestId('ai-advanced-attend').click()
  await expect(turn.getByTestId('ai-point-model')).toHaveText('modelo-b')
  await expect(turn).toContainText(t.origin.point)
  await expect(attend.getByTestId('ai-point-agent_preview')).toContainText(t.origin.orgDefault)
  // Ponto que nenhum código chama ainda (2.0r): "Em breve", sem origem e sem escolha de modelo.
  const followup = attend.getByTestId('ai-point-followup_turn')
  await expect(followup).toContainText(t.group.soon)
  await expect(followup).not.toContainText(t.origin.orgDefault)
  await expect(followup.getByTestId('ai-point-key')).toHaveCount(0)

  // A tela velha ainda oferece: quem recusa é o banco, dizendo onde a chave está.
  await spare.getByTestId('ai-key-delete').click()
  await accept(stale, c.aiCredentialDelete.yes)
  await expect(spare.getByTestId('ai-key-error')).toContainText(t.errors.credentialInUse)
  await expect(spare.getByTestId('ai-key-error')).toContainText(t.points.agent_turn)
  expect(await stored(A.orgId)).toHaveLength(2)

  // Tela nova: Eliminar travado e o motivo à vista; desativar também é recusado.
  await stale.reload()
  await expect(spare.getByTestId('ai-key-delete')).toBeDisabled()
  await expect(spare).toContainText(t.keysPage.inUse)
  await expect(spare).toContainText(t.points.agent_turn)
  await spare.getByTestId('ai-key-toggle').click()
  await accept(stale, c.aiCredentialOff.yes)
  await expect(spare.getByTestId('ai-key-error')).toContainText(t.errors.credentialInUse)
  expect((await stored(A.orgId)).every((r) => r.enabled)).toBe(true)

  // Voltar o uso ao padrão libera: desativa e exclui; abrir a janela sozinho não exclui.
  await attend.getByTestId('ai-point-reset').click()
  await accept(page, c.aiPointReset.yes)
  await expect.poll(async () => (await choices(A.orgId)).map((r) => r.use)).toEqual(['default'])
  await stale.reload()
  await spare.getByTestId('ai-key-toggle').click()
  await accept(stale, c.aiCredentialOff.yes)
  await expect(spare.getByTestId('ai-key-state')).toHaveText(t.keysPage.state.off)
  await spare.getByTestId('ai-key-delete').click()
  expect(await stored(A.orgId)).toHaveLength(2)
  await accept(stale, c.aiCredentialDelete.yes)
  await expect.poll(async () => (await stored(A.orgId)).map((r) => r.label)).toEqual(['Principal'])

  // Sem padrão, a última chave também sai.
  await page.reload()
  await defaults.getByTestId('ai-default-key').selectOption('')
  await defaults.getByTestId('ai-default-save').click()
  await accept(page, c.aiOrgDefaultRemove.yes)
  await expect.poll(() => choices(A.orgId)).toEqual([])
})

test('a clínica não vê chave de outra clínica; sem nada configurado, sem chave global', async ({
  page,
}) => {
  await seedAiKey(B.orgId, 'Segredo da B', '7777')
  await login(page, A)
  for (const path of [PROVIDERS, KEYS]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 })
    const html = await page.content()
    expect(html, path).not.toContain('Segredo da B')
    expect(html, path).not.toContain('7777')
    // O servidor dos testes tem OPENAI_API_KEY no ambiente: ela não vale mais como reserva.
    if (path === PROVIDERS) {
      await expect(page.getByTestId('ai-included-card')).toContainText(t.included.none)
    } else {
      await expect(page.getByTestId('ai-keys-card')).toContainText(t.keysPage.empty)
    }
  }
})

test('quem só vê agentes não altera nada e não entra nas chaves', async ({ page }) => {
  await seedAiKey(A.orgId, 'Principal')
  await login(page, VIEWER)
  await expect(page.getByTestId('nav-aiKeys')).toHaveCount(0)
  await page.getByTestId('nav-aiProviders').click()
  await expect(page.getByTestId('ai-default-card')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('ai-advanced-attend').click()
  await expect(page.getByTestId('ai-point-agent_turn')).toBeVisible()
  for (const id of [
    'ai-default-key',
    'ai-default-save',
    'ai-own-first',
    'ai-point-key',
    'ai-point-model',
    'ai-point-save',
    'ai-point-reset',
  ]) {
    await expect(page.getByTestId(id), id).toHaveCount(0)
  }
  expect((await page.goto(KEYS))?.status()).toBe(404)
})

test('sem a permissão: sem item no menu e 404', async ({ page }) => {
  await login(page, OUTSIDER)
  for (const item of ['nav-aiProviders', 'nav-aiKeys']) {
    await expect(page.getByTestId(item)).toHaveCount(0)
  }
  for (const path of [PROVIDERS, KEYS]) {
    expect((await page.goto(path))?.status(), path).toBe(404)
  }
})

test('clínica sem módulo de IA: sem item no menu e 404, também no endereço antigo', async ({
  page,
}) => {
  await login(page, NO_MODULE)
  for (const item of ['nav-aiProviders', 'nav-aiKeys']) {
    await expect(page.getByTestId(item)).toHaveCount(0)
  }
  for (const path of [PROVIDERS, KEYS, '/configuracoes/ia']) {
    expect((await page.goto(path))?.status(), path).toBe(404)
  }
})

test('o endereço antigo leva aos Provedores de IA', async ({ page }) => {
  await login(page, A)
  await page.goto('/configuracoes')
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await expect(page.getByTestId('settings-nav-ai')).toHaveCount(0)
  await page.goto('/configuracoes/ia')
  await expect(page).toHaveURL(/\/ia\/provedores$/)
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
  await page.goto(KEYS)
  await expect(page.getByTestId('ai-key-add')).toBeVisible()
  await switchToB(context)
  await addKey(page, { provider: 'openai', label: 'Principal', secret: KEY })

  await expect(
    page.getByRole('alert').filter({ hasText: t.errors.clinicChanged }).first(),
  ).toBeVisible()
  expect(await stored(A.orgId)).toEqual([])
  expect(await stored(B.orgId)).toEqual([])
})

test('1440, 834 e 390 px: as duas telas sem rolagem lateral', async ({ page }) => {
  await seedAiKey(A.orgId, 'Uma chave com um nome bem comprido para caber no celular')
  await login(page, A)
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(PROVIDERS)
    await page.getByTestId('ai-advanced-attend').click()
    await expect(page.getByTestId('ai-point-agent_turn')).toBeVisible({ timeout: 60_000 })
    await noSideScroll(page, `${PROVIDERS} ${width}px`)
    await page.goto(KEYS)
    await expect(page.getByTestId('ai-keys-card')).toBeVisible({ timeout: 60_000 })
    await noSideScroll(page, `${KEYS} ${width}px`)
  }
})
