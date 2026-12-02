// Administração da plataforma contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Pré-requisitos: `pnpm db:start` + `pnpm db:reset`; o e-mail de convite vai para a caixa de
// saída de teste (EMAIL_TRANSPORT=log). O segundo fator (TOTP) é cadastrado pela própria tela /admin/mfa.
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import { db } from './helpers/db'
import { acceptLink, waitForOutbox } from './helpers/outbox'
import { totp } from './helpers/totp'

// Os testes mexem nos fatores de MFA do mesmo usuário da plataforma: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const PLATFORM_USER_ID = '0a000000-0000-4000-8000-000000000005'

async function login(page: Page, email: string, password = DEV_PASSWORD) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
}

async function platformLoginWithMfa(page: Page) {
  // Começa sem segundo fator: o teste cadastra um novo e conhece a chave.
  await db('delete from auth.mfa_factors where user_id = $1', [PLATFORM_USER_ID])
  await login(page, 'plataforma@teste.local')
  // O administrador da plataforma não tem clínica: o login termina em /no-clinic.
  await expect(page).toHaveURL(/\/no-clinic$/)
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
  const secret = (await page.getByTestId('mfa-secret').textContent())?.trim() ?? ''
  expect(secret.length).toBeGreaterThan(10)
  await page.getByLabel(ptBR.admin.mfa.code).fill(totp(secret))
  await page.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
  await expect(page).toHaveURL(/\/admin$/)
  return secret
}

test('usuário comum acessando /admin recebe 404', async ({ page }) => {
  await login(page, 'admin.br@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  const res = await page.goto('/admin')
  expect(res?.status()).toBe(404)
  const mfa = await page.goto('/admin/mfa')
  expect(mfa?.status()).toBe(404)
  const clinics = await page.goto('/admin/clinics')
  expect(clinics?.status()).toBe(404)
})

test('sem sessão, /admin leva ao login', async ({ page }) => {
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin$/)
})

test('administrador sem MFA não passa de /admin/mfa; código errado não abre', async ({ page }) => {
  await db('delete from auth.mfa_factors where user_id = $1', [PLATFORM_USER_ID])
  await login(page, 'plataforma@teste.local')
  // O administrador da plataforma não tem clínica: o login termina em /no-clinic.
  await expect(page).toHaveURL(/\/no-clinic$/)
  await page.goto('/admin/clinics')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
  await expect(page.getByTestId('mfa-secret')).toBeVisible()
  await page.getByLabel(ptBR.admin.mfa.code).fill('000000')
  await page.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
  await expect(page.getByTestId('mfa-error')).toBeVisible()
  await page.goto('/admin/clinics')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
})

test('administrador com MFA cria a clínica, liga módulo e o convidado entra', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000)
  await platformLoginWithMfa(page)

  const stamp = Date.now()
  const slug = `go4-teste-${stamp}`
  const adminEmail = `go4-${stamp}@teste.local`

  await page.goto('/admin/clinics')
  await page.getByRole('button', { name: ptBR.admin.list.newClinic }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(ptBR.admin.form.name).fill('GO4 Teste')
  await dialog.getByLabel(ptBR.admin.form.slug).fill(slug)
  await dialog.getByLabel(ptBR.admin.form.country).selectOption('PT')
  await dialog.getByLabel(ptBR.admin.form.adminEmail).fill(adminEmail)
  await dialog.getByRole('button', { name: ptBR.admin.form.create }).click()

  // Cai na tela da clínica, sem erro.
  await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('admin-error')).toHaveCount(0)
  const detailUrl = page.url()

  // Na lista: país Portugal e moeda €.
  await page.goto('/admin/clinics')
  const row = page.getByTestId(`clinic-row-${slug}`)
  await expect(row).toContainText(ptBR.admin.countries.PT)
  await expect(row).toContainText('€')

  // Liga "Agente de atendimento" com franquia e confere depois de recarregar.
  await page.goto(detailUrl)
  const mod = page.getByTestId('module-ai_agent')
  await mod.getByRole('checkbox').check()
  await mod.getByRole('textbox').fill('20')
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST'),
    mod.getByRole('button', { name: ptBR.admin.detail.save }).click(),
  ])
  await page.reload()
  await expect(page.getByTestId('module-ai_agent').getByRole('checkbox')).toBeChecked()
  await expect(page.getByTestId('module-ai_agent').getByRole('textbox')).toHaveValue('20.00')

  // Registro de atividades: origem support na criação da clínica.
  const audit = await db<{ origin: string }>(
    `select l.origin from app.audit_log l join public.organizations o on o.id = l.organization_id
      where o.slug = $1 and l.entity = 'public.organizations' and l.action = 'insert'`,
    [slug],
  )
  expect(audit.map((a) => a.origin)).toEqual(['support'])

  // O convite chegou por e-mail (caixa de saída de teste): o link leva à página intermediária.
  const [invite] = await waitForOutbox(adminEmail, 1)
  expect(invite, 'e-mail de convite').toBeTruthy()
  const link = acceptLink(invite)
  expect(link).toContain('/auth/accept?token_hash=')
  expect(link).toContain('type=invite')
  const invited = new URL(link)
  const guestContext = await browser.newContext()
  const guest = await guestContext.newPage()
  await guest.goto(`${baseURL}${invited.pathname}${invited.search}`)
  // Abrir o link não gasta o convite: só o clique em "Continuar".
  await expect(guest).toHaveURL(/\/auth\/accept\?/)
  await guest.getByTestId('accept-continue').click()
  await expect(guest).toHaveURL(/\/auth\/set-password\?org=/)
  await guest.locator('input[name="password"]').fill(`Senha${stamp}abc`)
  await guest.locator('button[type="submit"]').click()
  await expect(guest.getByTestId('active-clinic-name')).toHaveText('GO4 Teste')
  // Eventos de acesso do primeiro acesso por convite (§15b).
  const events = await db<{ action: string }>(
    `select l.action from app.audit_log l join auth.users u on u.id = l.actor_user_id
      where u.email = $1 and l.action in ('password_changed', 'invite_accepted', 'login')`,
    [adminEmail],
  )
  expect(events.map((e) => e.action).sort()).toEqual([
    'invite_accepted',
    'login',
    'password_changed',
  ])
  // O link é de uso único.
  await guest.context().clearCookies()
  await guest.goto(`${baseURL}${invited.pathname}${invited.search}`)
  await guest.getByTestId('accept-continue').click()
  await expect(guest).toHaveURL(/\/login\?error=invite/)
  await guestContext.close()
})

test('clínica recusada mantém país, moeda e idioma escolhidos; reenviar cria assim', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const slug = `recusada-${stamp}`
  const adminEmail = `recusada-${stamp}@teste.local`
  await platformLoginWithMfa(page)
  await page.goto('/admin/clinics')
  await page.getByRole('button', { name: ptBR.admin.list.newClinic }).click()
  const dialog = page.getByRole('dialog')
  const name = dialog.getByLabel(ptBR.admin.form.name)
  const submit = dialog.getByRole('button', { name: ptBR.admin.form.create })

  // A conferência do navegador continua valendo: campo obrigatório vazio não envia nada.
  const posts: string[] = []
  const countPost = (r: { method(): string; url(): string }) => {
    if (r.method() === 'POST') posts.push(r.url())
  }
  page.on('request', countPost)
  await submit.click()
  expect(await name.evaluate((el) => el.matches(':invalid'))).toBe(true)
  // Um envio sairia na hora do clique; a folga cobre o pedido que demorasse a aparecer.
  await page.waitForTimeout(1000)
  expect(posts).toEqual([])
  page.off('request', countPost)

  await name.fill('Clínica Recusada')
  await dialog.getByLabel(ptBR.admin.form.slug).fill('clinica-teste-pt')
  const country = dialog.getByLabel(ptBR.admin.form.country)
  await country.selectOption('PT')
  await dialog.getByLabel(ptBR.admin.form.locale).selectOption('pt-BR')
  await dialog.getByLabel(ptBR.admin.form.adminEmail).fill(adminEmail)
  await submit.click()
  await expect(page.getByTestId('admin-form-error')).toHaveText(ptBR.admin.errors.slugTaken)
  await expect(country).toHaveValue('PT')
  await expect(dialog.locator('input[name="currency"]')).toHaveValue('EUR')
  await expect(dialog.getByLabel(ptBR.admin.form.locale)).toHaveValue('pt-BR')
  await expect(name).toHaveValue('Clínica Recusada')

  await dialog.getByLabel(ptBR.admin.form.slug).fill(slug)
  await submit.click()
  await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}/)
  const [row] = await db<{ country: string; currency: string; locale: string }>(
    'select country, currency, locale from public.organizations where slug = $1',
    [slug],
  )
  expect(row).toEqual({ country: 'PT', currency: 'EUR', locale: 'pt-BR' })

  // Máximo abaixo de quem já está na equipe: o número digitado continua no campo. A segunda
  // pessoa é só deste teste: vincular alguém do seed mudaria o registro de acesso dele nos
  // testes que rodam depois ou em paralelo.
  const [{ id: extra }] = await db<{ id: string }>(
    `insert into auth.users (id, email, email_confirmed_at)
     values (gen_random_uuid(), $1, now()) returning id`,
    [`extra-${stamp}@teste.local`],
  )
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status)
     select o.id, $2::uuid, 'administrative', 'active' from public.organizations o
      where o.slug = $1`,
    [slug, extra],
  )
  await page.reload()
  const max = page.getByTestId('max-users-form').getByRole('spinbutton')
  await max.fill('1')
  await page
    .getByTestId('max-users-form')
    .getByRole('button', { name: ptBR.admin.detail.save })
    .click()
  await expect(page.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.belowCurrentUsage)
  await expect(max).toHaveValue('1')

  // Módulo recusado (franquia inválida): o interruptor e o valor continuam como a pessoa deixou.
  const mod = page.getByTestId('module-ai_agent')
  await mod.getByRole('checkbox').check()
  await mod.getByRole('textbox').fill('abc')
  await mod.getByRole('button', { name: ptBR.admin.detail.save }).click()
  // Cada formulário mostra o próprio aviso.
  await expect(mod.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.invalidAllowance)
  await expect(mod.getByRole('checkbox')).toBeChecked()
  await expect(mod.getByRole('textbox')).toHaveValue('abc')
  await mod.getByRole('textbox').fill('15')
  await mod.getByRole('button', { name: ptBR.admin.detail.save }).click()
  await expect
    .poll(async () => {
      const rows = await db<{ cents: string }>(
        `select m.ai_allowance_cents::text as cents from public.org_modules m
           join public.organizations o on o.id = m.organization_id
          where o.slug = $1 and m.module_key = 'ai_agent' and m.enabled`,
        [slug],
      )
      return rows[0]?.cents
    })
    .toBe('1500')
})

test('falha ao gravar módulo ou máximo mostra aviso e mantém o digitado', async ({ page }) => {
  test.setTimeout(120_000)
  const ORG_PT = '0b000000-0000-4000-8000-000000000002'
  await platformLoginWithMfa(page)
  await page.goto(`/admin/clinics/${ORG_PT}`)
  const mod = page.getByTestId('module-ai_agent')
  const max = page.getByTestId('max-users-form')
  const save = { name: ptBR.admin.detail.save }

  // O servidor responde 500 (ou a ação sumiu depois de uma publicação): nada é gravado.
  const url = `**/admin/clinics/${ORG_PT}`
  await page.route(url, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'erro' })
      : route.continue(),
  )
  await mod.getByRole('textbox').fill('33')
  await mod.getByRole('button', save).click()
  await expect(mod.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.notSaved)
  await expect(mod.getByRole('textbox')).toHaveValue('33')

  // Sem rede.
  await page.unroute(url)
  await page.route(url, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  )
  await max.getByRole('spinbutton').fill('7')
  await max.getByRole('button', save).click()
  await expect(max.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.notSaved)
  await expect(max.getByRole('spinbutton')).toHaveValue('7')
  await expect(page).toHaveURL(new RegExp(`/admin/clinics/${ORG_PT}$`))
})

test('convite do primeiro administrador recusado mantém o e-mail digitado', async ({ page }) => {
  test.setTimeout(120_000)
  const orgId = '0b000000-0000-4000-8000-0000000012e1'
  await db('delete from public.organizations where id = $1', [orgId])
  await db('delete from app.email_requests')
  await db(
    `insert into public.organizations (id, name, slug, country, currency, locale, timezone)
     values ($1, 'Clínica Sem Ninguém', 'clinica-sem-ninguem', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon')`,
    [orgId],
  )
  try {
    await platformLoginWithMfa(page)
    await page.goto(`/admin/clinics/${orgId}`)
    const email = page.getByLabel(ptBR.admin.detail.inviteTitle)
    await email.fill('prof.pt@teste.local')
    await page.getByRole('button', { name: ptBR.admin.detail.invite }).click()
    await expect(page.getByText(ptBR.admin.errors.userExists)).toBeVisible()
    await expect(email).toHaveValue('prof.pt@teste.local')
  } finally {
    await db('delete from public.organizations where id = $1', [orgId])
  }
})
