// Administração da plataforma contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Pré-requisitos: `pnpm db:start` + `pnpm db:reset`; o e-mail de convite vai para a caixa de
// saída de teste (EMAIL_TRANSPORT=log). O segundo fator (TOTP) é cadastrado pela própria tela /admin/mfa.
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import { accept, dismiss, expectConfirm } from './helpers/confirm'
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

// Cota da clínica (centavos de US$, como texto) e os módulos de IA ligados nela.
async function allowanceOf(slug: string) {
  const [row] = await db<{ cents: string | null }>(
    'select ai_monthly_allowance_cents::text as cents from public.organizations where slug = $1',
    [slug],
  )
  return row?.cents
}

const aiModulesOf = (slug: string) =>
  db<{ module_key: string; old_cents: string | null }>(
    `select m.module_key, m.ai_allowance_cents::text as old_cents from public.org_modules m
       join public.organizations o on o.id = m.organization_id
      where o.slug = $1 and m.enabled
        and m.module_key in ('ai_agent', 'internal_assistant', 'ai_records')
      order by m.module_key`,
    [slug],
  )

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
  // O endereço interno sai do nome; o carimbo no nome deixa cada rodada com o seu.
  const clinicName = `GO4 Teste ${stamp}`
  const slug = `go4-teste-${stamp}`
  const adminEmail = `go4-${stamp}@teste.local`

  await page.goto('/admin/clinics')
  await page.getByRole('button', { name: ptBR.admin.list.newClinic }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(ptBR.admin.form.name).fill(clinicName)
  await dialog.getByLabel(ptBR.admin.form.country).selectOption('PT')
  // Espera o fuso e o idioma serem preenchidos automaticamente ao trocar o país.
  await expect(dialog.getByLabel(ptBR.admin.form.timezone)).toHaveValue('Europe/Lisbon')
  await expect(dialog.getByLabel(ptBR.admin.form.locale)).toHaveValue('pt-PT')
  await dialog.getByLabel(ptBR.admin.form.adminEmail).fill(adminEmail)
  await Promise.all([
    page.waitForURL(/\/admin\/clinics\/[0-9a-f-]{36}$/),
    dialog.getByRole('button', { name: ptBR.admin.form.create }).click(),
  ])

  // Cai na tela da clínica, sem erro.
  await expect(page.getByTestId('admin-error')).toHaveCount(0)
  const detailUrl = page.url()

  // Na lista: país Portugal e moeda €.
  await page.goto('/admin/clinics')
  const row = page.getByTestId(`clinic-row-${slug}`)
  await expect(row).toContainText(ptBR.admin.countries.PT)
  await expect(row).toContainText('€')

  // Liga "Agente de atendimento" e define a cota única em dólar. Cada gravação é esperada pelo
  // efeito no banco antes de seguir: recarregar antes disso cancelaria o envio.
  await page.goto(detailUrl)
  const mod = page.getByTestId('module-ai_agent')
  await mod.getByRole('checkbox').check()
  await expect
    .poll(async () => (await aiModulesOf(slug)).map((m) => m.module_key))
    .toEqual(['ai_agent'])
  await page.getByTestId('clinic-tab-ai').click()
  const aiForm = page.getByTestId('ai-allowance-form')
  await aiForm.getByRole('textbox').fill('20')
  await aiForm.getByRole('button', { name: ptBR.admin.detail.save }).click()
  await expect.poll(() => allowanceOf(slug)).toBe('2000')
  await page.reload()
  await expect(page.getByTestId('module-ai_agent').getByRole('checkbox')).toBeChecked()
  // A cota agora fica no cartão de IA, não no módulo.
  await page.getByTestId('clinic-tab-ai').click()
  await expect(page.getByTestId('ai-allowance-form').getByRole('textbox')).toHaveValue('20,00')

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
  await expect(guest.getByTestId('active-clinic-name')).toHaveText(clinicName)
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

async function openNewClinic(page: Page) {
  await page.goto('/admin/clinics')
  await page.getByRole('button', { name: ptBR.admin.list.newClinic }).click()
  return page.getByRole('dialog')
}

const clinicsNamed = (name: string) =>
  db<{ slug: string }>('select slug from public.organizations where name = $1 order by slug', [
    name,
  ])

test('nova clínica: trocar o país troca fuso, moeda e idioma; não há campo de endereço', async ({
  page,
}) => {
  await platformLoginWithMfa(page)
  const dialog = await openNewClinic(page)
  const country = dialog.getByLabel(ptBR.admin.form.country)
  const timezone = dialog.getByLabel(ptBR.admin.form.timezone)
  const currency = dialog.getByLabel(ptBR.admin.form.currency)
  const locale = dialog.getByLabel(ptBR.admin.form.locale)
  const zones = ptBR.admin.timezones

  await expect(dialog.locator('input[name="slug"]')).toHaveCount(0)
  await expect(dialog.getByText(ptBR.admin.form.nameHelp)).toBeVisible()
  await expect(dialog.getByText(ptBR.admin.form.countryHelp)).toBeVisible()
  await expect(dialog.getByText(ptBR.admin.form.timezoneHelp)).toBeVisible()

  await expect(country).toHaveValue('PT')
  await expect(timezone).toHaveValue('Europe/Lisbon')
  await expect(timezone.locator('option')).toHaveText([zones.lisbon, zones.azores])
  await expect(currency).toHaveValue(ptBR.admin.currencies.EUR)
  await expect(currency).toHaveAttribute('readonly', '')
  await expect(locale).toHaveValue('pt-PT')
  await expect(locale.locator('option')).toHaveText([
    ptBR.admin.locales.ptBR,
    ptBR.admin.locales.ptPT,
  ])

  await country.selectOption('BR')
  await expect(timezone).toHaveValue('America/Sao_Paulo')
  await expect(timezone.locator('option')).toHaveText([
    zones.saoPaulo,
    zones.manaus,
    zones.rioBranco,
    zones.noronha,
  ])
  await expect(currency).toHaveValue(ptBR.admin.currencies.BRL)
  await expect(locale).toHaveValue('pt-BR')
})

test('duas clínicas com o mesmo nome são criadas, com endereços diferentes', async ({ page }) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const name = `Clínica Gêmea ${stamp}`
  await platformLoginWithMfa(page)
  for (const n of [1, 2]) {
    const dialog = await openNewClinic(page)
    await dialog.getByLabel(ptBR.admin.form.name).fill(name)
    await dialog.getByLabel(ptBR.admin.form.adminEmail).fill(`gemea${n}-${stamp}@teste.local`)
    await dialog.getByRole('button', { name: ptBR.admin.form.create }).click()
    await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}$/)
  }
  expect((await clinicsNamed(name)).map((c) => c.slug)).toEqual([
    `clinica-gemea-${stamp}`,
    `clinica-gemea-${stamp}-2`,
  ])
})

test('e-mail que já tem conta: avisa, não cria, mantém o escolhido; reenviar cria assim', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const clinicName = `Clínica Recusada ${stamp}`
  const slug = `clinica-recusada-${stamp}`
  const adminEmail = `recusada-${stamp}@teste.local`
  await platformLoginWithMfa(page)
  const dialog = await openNewClinic(page)
  const name = dialog.getByLabel(ptBR.admin.form.name)
  const email = dialog.getByLabel(ptBR.admin.form.adminEmail)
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

  // Escolhas diferentes do padrão, para a prova de que nada volta ao padrão.
  await name.fill(clinicName)
  const country = dialog.getByLabel(ptBR.admin.form.country)
  const timezone = dialog.getByLabel(ptBR.admin.form.timezone)
  const locale = dialog.getByLabel(ptBR.admin.form.locale)
  await country.selectOption('BR')
  await timezone.selectOption('America/Manaus')
  await locale.selectOption('pt-PT')
  await email.fill('Prof.PT@teste.local')
  await expect(email).not.toHaveAttribute('aria-invalid', 'true')
  await submit.click()

  await expect(page.getByTestId('admin-form-error')).toHaveText(ptBR.admin.form.emailHasAccount)
  await expect(dialog.getByText(ptBR.admin.form.emailTaken)).toBeVisible()
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  await expect(email).toHaveAccessibleDescription(ptBR.admin.form.emailTaken)
  await expect(page).toHaveURL(/\/admin\/clinics$/)
  expect(await clinicsNamed(clinicName)).toEqual([])
  await expect(name).toHaveValue(clinicName)
  await expect(country).toHaveValue('BR')
  await expect(timezone).toHaveValue('America/Manaus')
  await expect(locale).toHaveValue('pt-PT')
  await expect(dialog.getByLabel(ptBR.admin.form.currency)).toHaveValue(ptBR.admin.currencies.BRL)
  await expect(email).toHaveValue('Prof.PT@teste.local')

  await email.fill(adminEmail)
  await submit.click()
  await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}/)
  const rows = await db(
    'select slug, country, currency, locale, timezone from public.organizations where name = $1',
    [clinicName],
  )
  expect(rows).toEqual([
    { slug, country: 'BR', currency: 'BRL', locale: 'pt-PT', timezone: 'America/Manaus' },
  ])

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

  // Cota inválida no cartão "Inteligência artificial": o campo continua como a pessoa deixou.
  await page.getByTestId('clinic-tab-ai').click()
  const aiForm = page.getByTestId('ai-allowance-form')
  await aiForm.getByRole('textbox').fill('abc')
  await aiForm.getByRole('button', { name: ptBR.admin.detail.save }).click()
  // O formulário de IA mostra o próprio aviso.
  await expect(aiForm.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.invalidAllowance)
  await expect(aiForm.getByRole('textbox')).toHaveValue('abc')
  await aiForm.getByRole('textbox').fill('15')
  await aiForm.getByRole('button', { name: ptBR.admin.detail.save }).click()
  await expect
    .poll(async () => {
      const rows = await db<{ cents: string }>(
        `select o.ai_monthly_allowance_cents::text as cents from public.organizations o
           where o.slug = $1`,
        [slug],
      )
      return rows[0]?.cents
    })
    .toBe('1500')
  await expect(aiForm.getByRole('textbox')).toHaveValue('15,00')
  await expect(aiForm.getByTestId('admin-error')).toHaveCount(0)
})

test('falha ao gravar módulo, cota de IA ou máximo mostra aviso e mantém o digitado', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const ORG_PT = '0b000000-0000-4000-8000-000000000002'
  await platformLoginWithMfa(page)
  await page.goto(`/admin/clinics/${ORG_PT}`)
  const mod = page.getByTestId('module-ai_agent')
  const aiForm = page.getByTestId('ai-allowance-form')
  const max = page.getByTestId('max-users-form')
  const save = { name: ptBR.admin.detail.save }

  // O servidor responde 500 (ou a ação sumiu depois de uma publicação): nada é gravado.
  const url = `**/admin/clinics/${ORG_PT}`
  await page.route(url, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'erro' })
      : route.continue(),
  )
  // Módulo: grava ao ligar; a falha devolve o interruptor ao valor anterior.
  await expect(mod.getByRole('checkbox')).not.toBeChecked()
  await mod.getByRole('checkbox').click() // click, não check(): com a falha o interruptor volta e check() acusaria
  await expect(page.getByTestId('admin-error').first()).toHaveText(ptBR.admin.errors.notSaved)
  await expect(mod.getByRole('checkbox')).not.toBeChecked()

  // Cota de IA: erro 500 mantém o digitado.
  await page.getByTestId('clinic-tab-ai').click()
  await aiForm.getByRole('textbox').fill('33')
  await aiForm.getByRole('button', save).click()
  await expect(aiForm.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.notSaved)
  await expect(aiForm.getByRole('textbox')).toHaveValue('33')

  // Sem rede.
  await page.unroute(url)
  await page.route(url, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  )
  await page.getByTestId('clinic-tab-overview').click()
  await max.getByRole('spinbutton').fill('7')
  await max.getByRole('button', save).click()
  await expect(max.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.notSaved)
  await expect(max.getByRole('spinbutton')).toHaveValue('7')
  await expect(page).toHaveURL(new RegExp(`/admin/clinics/${ORG_PT}$`))
})

test('ficha de clínica de Portugal: a cota de IA é em dólar e a moeda continua em euro', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await platformLoginWithMfa(page)
  await page.goto('/admin/clinics/0b000000-0000-4000-8000-000000000002')
  await page.getByTestId('clinic-tab-ai').click()
  const ai = page.getByRole('region', { name: ptBR.admin.detail.aiTitle })
  await expect(ai.getByLabel(ptBR.admin.detail.aiAllowance)).toBeVisible()
  await expect(ai).toContainText('US$')
  await expect(ai).not.toContainText('€')
  await expect(ai).not.toContainText('R$')

  // Os blocos dos módulos só ligam e desligam: nenhum campo de franquia.
  await page.getByTestId('clinic-tab-overview').click()
  const blocks = page.locator('[data-testid^="module-"]')
  await expect(blocks).toHaveCount(6)
  // A linha do módulo deixou de ser um formulário (grava ao mexer no interruptor).
  await expect(page.locator('form[data-testid^="module-"]')).toHaveCount(0)
  await expect(blocks.locator('input:not([type="checkbox"]):not([type="hidden"])')).toHaveCount(0)
  const modules = page.getByRole('region', { name: ptBR.admin.detail.modules })
  await expect(modules).not.toContainText(/franquia|cota|US\$|€/i)

  const data = page.getByRole('region', { name: ptBR.admin.detail.data })
  const currency = data.locator('dt', { hasText: ptBR.admin.list.currency })
  await expect(currency.locator('xpath=following-sibling::dd')).toHaveText('€')
})

test('nova clínica com IA: cota inválida não cria nada; corrigida, nasce com módulo e cota', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const clinicName = `Clínica Com IA ${stamp}`
  const slug = `clinica-com-ia-${stamp}`
  const adminEmail = `com-ia-${stamp}@teste.local`
  await platformLoginWithMfa(page)
  const dialog = await openNewClinic(page)
  const name = dialog.getByLabel(ptBR.admin.form.name)
  const email = dialog.getByLabel(ptBR.admin.form.adminEmail)
  const agent = dialog.getByRole('checkbox', { name: ptBR.admin.modulesNames.ai_agent })
  const allowance = dialog.getByLabel(ptBR.admin.detail.aiAllowance)
  const submit = dialog.getByRole('button', { name: ptBR.admin.form.create })

  // O campo da cota só aparece com algum módulo de IA ligado.
  await expect(agent).not.toBeChecked()
  await expect(allowance).toHaveCount(0)
  await name.fill(clinicName)
  await email.fill(adminEmail)
  await agent.check()
  await allowance.fill('abc')
  await submit.click()

  await expect(dialog.getByText(ptBR.admin.errors.invalidAllowance)).toBeVisible()
  await expect(allowance).toHaveAttribute('aria-invalid', 'true')
  await expect(allowance).toHaveValue('abc')
  await expect(agent).toBeChecked()
  await expect(name).toHaveValue(clinicName)
  await expect(email).toHaveValue(adminEmail)
  await expect(page).toHaveURL(/\/admin\/clinics$/)
  expect(await clinicsNamed(clinicName)).toEqual([])
  expect(await db('select id from auth.users where email = $1', [adminEmail])).toEqual([])

  // Corrige e reenvia: o que estava escolhido vai junto.
  await allowance.fill('5')
  await submit.click()
  await expect(page).toHaveURL(/\/admin\/clinics\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('admin-error')).toHaveCount(0)
  const mod = page.getByTestId('module-ai_agent')
  await expect(mod.getByRole('checkbox')).toBeChecked()
  await expect(page.getByTestId('module-ai_records').getByRole('checkbox')).not.toBeChecked()
  await page.getByTestId('clinic-tab-ai').click()
  await expect(page.getByTestId('ai-allowance-current')).toContainText('5,00 US$')
  await expect(page.getByTestId('ai-allowance-form').getByRole('textbox')).toHaveValue('5,00')
  expect(await allowanceOf(slug)).toBe('500')
  expect(await aiModulesOf(slug)).toEqual([{ module_key: 'ai_agent', old_cents: null }])

  // Franquia antiga já gravada num módulo (como pode haver em produção): desligar e ligar o
  // módulo pela tela não a apaga.
  await db(
    `update public.org_modules m set ai_allowance_cents = 2000 from public.organizations o
      where o.id = m.organization_id and o.slug = $1 and m.module_key = 'ai_agent'`,
    [slug],
  )
  const stored = () =>
    db<{ enabled: boolean; old_cents: string | null }>(
      `select m.enabled, m.ai_allowance_cents::text as old_cents from public.org_modules m
         join public.organizations o on o.id = m.organization_id
        where o.slug = $1 and m.module_key = 'ai_agent'`,
      [slug],
    )
  // Os módulos ficam na aba Visão geral.
  await page.getByTestId('clinic-tab-overview').click()
  for (const enabled of [false, true]) {
    if (enabled) await mod.getByRole('checkbox').check()
    else {
      await mod.getByRole('checkbox').click()
      await accept(page, ptBR.admin.detail.moduleOffYes)
    }
    await expect.poll(stored).toEqual([{ enabled, old_cents: '2000' }])
  }
  expect(await allowanceOf(slug)).toBe('500')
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
    // O convite fica na aba Membros.
    await page.goto(`/admin/clinics/${orgId}?aba=members`)
    const email = page.getByLabel(ptBR.admin.detail.inviteTitle)
    await email.fill('prof.pt@teste.local')
    await page.getByRole('button', { name: ptBR.admin.detail.invite }).click()
    await expect(page.getByText(ptBR.admin.errors.userExists)).toBeVisible()
    await expect(email).toHaveValue('prof.pt@teste.local')
  } finally {
    await db('delete from public.organizations where id = $1', [orgId])
  }
})

test('módulo grava ao ligar e ao desligar, sem botão Salvar; desligar pede confirmação', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const ORG_PT = '0b000000-0000-4000-8000-000000000002'
  const name = ptBR.admin.modulesNames.web_chat
  const stored = async () => {
    const rows = await db<{ enabled: boolean }>(
      "select enabled from public.org_modules where organization_id = $1 and module_key = 'web_chat'",
      [ORG_PT],
    )
    return rows[0]?.enabled ?? false
  }
  await db(
    "delete from public.org_modules where organization_id = $1 and module_key = 'web_chat'",
    [ORG_PT],
  )
  await platformLoginWithMfa(page)
  await page.goto(`/admin/clinics/${ORG_PT}`)
  const mod = page.getByTestId('module-web_chat')
  const toggle = mod.getByRole('checkbox', { name })

  // A linha do módulo não tem botão (nem Salvar): o interruptor é role checkbox.
  await expect(mod.getByRole('button')).toHaveCount(0)
  await expect(toggle).not.toBeChecked()

  // Ligar grava na hora, sem confirmação, e avisa.
  await toggle.check()
  await expect(mod.getByRole('status')).toHaveText(ptBR.admin.detail.moduleOn)
  await expect.poll(stored).toBe(true)
  await page.reload()
  await expect(page.getByTestId('module-web_chat').getByRole('checkbox')).toBeChecked()

  // Desligar: Cancelar mantém ligado e não grava.
  await toggle.click()
  const dialog = await expectConfirm(page, ptBR.admin.detail.moduleOffTitle.replace('{name}', name))
  await expect(dialog.getByRole('button', { name: ptBR.admin.detail.moduleOffYes })).toBeVisible()
  await dismiss(page)
  await expect(toggle).toBeChecked()
  expect(await stored()).toBe(true)

  // Desligar de fato.
  await toggle.click()
  await accept(page, ptBR.admin.detail.moduleOffYes)
  await expect(mod.getByRole('status')).toHaveText(ptBR.admin.detail.moduleOff)
  await expect.poll(stored).toBe(false)
  await page.reload()
  await expect(page.getByTestId('module-web_chat').getByRole('checkbox')).not.toBeChecked()
})
