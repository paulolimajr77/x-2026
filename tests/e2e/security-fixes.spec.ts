// 1.32 PR 1 (auditoria de segurança de 07/12): cookie de sessão HttpOnly e de 7 dias (A), CSP
// só relatório + Permissions-Policy sem nenhum relatório nas telas principais (B) e link de troca
// de senha de 1 hora, recusado sem gastar o token (F).
// 1.32 PR 2 (bloco "permissões cobradas no banco", clínica própria): a caixa "1ª parcela já paga"
// da Nova venda só com sales.first_paid (J1) e, sem "Ver equipe", a agenda ainda mostra o nome do
// colega profissional (J2).
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { acceptLink, readOutbox, waitForOutbox } from './helpers/outbox'
import { DEV_PASSWORD, ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

const SEVEN_DAYS = 7 * 24 * 60 * 60
const ADMIN_ID = 'e1320000-0000-4000-8000-000000000001'
const ADMIN_EMAIL = 'plataforma.1-32@teste.local'
const RESET_ID = 'e1320000-0000-4000-8000-000000000002'
const RESET_EMAIL = 'troca-senha.1-32@teste.local'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
}

/** Guarda cada violação da CSP (o evento do navegador e o POST ao /api/csp-report). */
async function watchCsp(page: Page): Promise<string[]> {
  const seen: string[] = []
  await page.exposeFunction('__cspViolation', (d: string) => seen.push(d))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      ;(window as unknown as { __cspViolation: (d: string) => void }).__cspViolation(
        `${e.effectiveDirective} ${e.blockedURI}`,
      )
    })
  })
  page.on('request', (req) => {
    if (req.url().includes('/api/csp-report')) seen.push(`relatório: ${req.postData() ?? ''}`)
  })
  return seen
}

test('cookie de sessão HttpOnly e de no máximo 7 dias', async ({ page, context }) => {
  await login(page, 'admin.pt@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  const session = (await context.cookies()).filter((c) => c.name.startsWith('sb-'))
  expect(session.length).toBeGreaterThan(0)
  const now = Date.now() / 1000
  for (const c of session) {
    expect(c.httpOnly, c.name).toBe(true)
    expect(c.sameSite, c.name).toBe('Lax')
    expect(c.path, c.name).toBe('/')
    expect(c.expires, c.name).toBeGreaterThan(now)
    expect(c.expires, c.name).toBeLessThanOrEqual(now + SEVEN_DAYS + 60)
  }
  // O navegador não enxerga a sessão por JavaScript.
  const visible = await page.evaluate(() => document.cookie)
  expect(visible).not.toMatch(/sb-/)
})

test('login e Início respondem com CSP (relatório) e Permissions-Policy', async ({ page }) => {
  const loginRes = await page.goto('/login')
  const headers = loginRes?.headers() ?? {}
  expect(headers['content-security-policy-report-only']).toMatch(/'nonce-[^']+'/)
  expect(headers['content-security-policy']).toBeUndefined()
  expect(headers['permissions-policy']).toBe(
    'camera=(), microphone=(self), geolocation=(), payment=(), usb=()',
  )
  await login(page, 'admin.pt@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  const home = await page.goto('/')
  expect(home?.headers()['content-security-policy-report-only']).toMatch(/'nonce-[^']+'/)
  expect(home?.headers()['permissions-policy']).toContain('camera=()')
})

test('telas principais sem nenhum relatório da CSP', async ({ page }) => {
  const seen = await watchCsp(page)
  await login(page, 'admin.pt@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
  for (const path of ['/', '/agenda', '/pacientes', '/vendas', '/financeiro']) {
    await page.goto(path)
    await page.waitForLoadState('load')
    // Algumas telas continuam buscando dado (rede nunca para): dá tempo aos scripts rodarem.
    await page.waitForTimeout(1500)
  }
  expect(seen).toEqual([])
})

test('/admin (com MFA feito no servidor) sem nenhum relatório da CSP', async ({ page }) => {
  await ensurePlatformAdmin(ADMIN_ID, ADMIN_EMAIL)
  const seen = await watchCsp(page)
  await platformLoginWithMfa(page, ADMIN_ID, ADMIN_EMAIL)
  await page.waitForLoadState('load')
  await page.waitForTimeout(1500)
  expect(seen).toEqual([])
})

test('link de troca de senha vencido: "O link expirou" e o token continua valendo', async ({
  page,
}) => {
  // Conta própria, sem clínica, para não disputar a senha do seed com outros testes.
  await db(
    `insert into auth.users (
       instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
       confirmation_token, recovery_token, email_change_token_new, email_change,
       email_change_token_current, phone_change, phone_change_token, reauthentication_token
     ) values (
       '00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
       extensions.crypt($3, extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
       '', '', '', '', '', '', '', ''
     ) on conflict (id) do nothing`,
    [RESET_ID, RESET_EMAIL, DEV_PASSWORD],
  )
  await db(
    `delete from app.email_requests
      where email_sha256 = encode(extensions.digest($1, 'sha256'), 'hex')`,
    [RESET_EMAIL],
  )

  const before = readOutbox(RESET_EMAIL).length
  await page.goto('/login/recuperar')
  await page.locator('input[type="email"]').fill(RESET_EMAIL)
  await page.getByRole('button', { name: ptBR.recover.submit, exact: true }).click()
  await expect(page.getByTestId('recover-sent')).toBeVisible()
  const sent = await waitForOutbox(RESET_EMAIL, before + 1)
  const link = acceptLink(sent[sent.length - 1])
  const url = new URL(link)
  expect(url.searchParams.get('type')).toBe('recovery')
  const exp = Number(url.searchParams.get('exp'))
  expect(exp).toBeGreaterThan(Date.now() / 1000 + 3500)
  expect(exp).toBeLessThanOrEqual(Date.now() / 1000 + 3600 + 60)
  expect(url.searchParams.get('sig')).toMatch(/^[0-9a-f]{64}$/)

  // Prazo trocado para o passado (a assinatura deixa de bater): mensagem de link expirado.
  const expired = new URL(link)
  expired.searchParams.set('exp', String(Math.floor(Date.now() / 1000) - 60))
  await page.goto(expired.toString())
  await expect(page).toHaveURL(/\/login\?error=expired/)
  await expect(page.getByTestId('login-error')).toHaveText(ptBR.errors.expired)

  // O token não foi gasto: o link verdadeiro ainda leva a "Definir senha".
  await page.goto(link)
  await page.getByTestId('accept-continue').click()
  await expect(page).toHaveURL(/\/auth\/set-password$/)
})

test.describe('1.32 PR 2: permissões cobradas no banco', () => {
  test.describe.configure({ mode: 'serial' })
  // Servidor de desenvolvimento frio compila cada tela na primeira visita.
  test.setTimeout(120_000)

  const ORG = '1a32b000-0000-4000-8000-00000000000a'
  const OWNER = {
    userId: '1a32b000-0000-4000-8000-000000000001',
    orgId: ORG,
    slug: 'e2e-permissoes-banco',
    orgName: 'Clínica E2E Permissões no banco',
    email: 'permissoes-admin.e2e@teste.local',
    password: DEV_PASSWORD,
    role: 'admin' as const,
    fullName: 'Gestora Permissões',
  }
  const SELLER_ROLE = 'Vendas sem 1ª parcela'
  const SELLER = {
    userId: '1a32b000-0000-4000-8000-000000000002',
    orgId: ORG,
    email: 'permissoes-vendas.e2e@teste.local',
    password: DEV_PASSWORD,
    role: SELLER_ROLE,
    fullName: 'Vítor Vendas',
  }
  const AGENDA_ROLE = 'Agenda sem equipe'
  const DESK = {
    userId: '1a32b000-0000-4000-8000-000000000003',
    orgId: ORG,
    email: 'permissoes-agenda.e2e@teste.local',
    password: DEV_PASSWORD,
    role: AGENDA_ROLE,
    fullName: 'Rosa Agenda',
  }
  const COLLEAGUE = {
    userId: '1a32b000-0000-4000-8000-000000000004',
    orgId: ORG,
    email: 'permissoes-colega.e2e@teste.local',
    password: DEV_PASSWORD,
    role: 'Profissional' as const,
    fullName: 'Dra. Colega Equipe',
    collaboratorType: 'health_professional' as const,
  }
  const SERVICE = '1a32b000-0000-4000-8000-0000000000e1'
  const PATIENT = '1a32b000-0000-4000-8000-0000000000f1'
  const APPOINTMENT = '1a32b000-0000-4000-8000-0000000000c1'
  const sp = ptPT.sales.panel
  // Hoje no fuso da clínica (AAAA-MM-DD).
  const todayLisbon = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(new Date())

  async function cleanup() {
    await removeTempMember(OWNER)
    await db('delete from auth.users where id = any ($1::uuid[])', [
      [SELLER.userId, DESK.userId, COLLEAGUE.userId],
    ])
  }

  test.beforeAll(async () => {
    await cleanup()
    await createTempMember(OWNER)
    await db('update public.organizations set max_users = 10 where id = $1', [ORG])
    // Vende (sales.create) mas não tem sales.first_paid.
    await db(
      `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
       insert into public.role_permissions (role_id, organization_id, permission_key, scope)
       select r.id, $1, k, case when k = 'patients.view' then 'team' end
         from r, unnest(array['sales.view', 'sales.finance_view', 'sales.create', 'patients.view']) k`,
      [ORG, SELLER_ROLE],
    )
    // Vê a agenda de toda a equipe, sem clinic_settings.team_view.
    await db(
      `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
       insert into public.role_permissions (role_id, organization_id, permission_key, scope)
       select r.id, $1, k, 'team'
         from r, unnest(array['agenda.view', 'patients.view']) k`,
      [ORG, AGENDA_ROLE],
    )
    await addTempPerson(SELLER)
    await addTempPerson(DESK)
    await addTempPerson(COLLEAGUE)
    await db(
      `insert into public.services (id, organization_id, name, duration_min, sells_single,
         sells_package, single_price_cents)
       values ($1, $2, 'Pilates Permissões', 60, true, true, 2000)`,
      [SERVICE, ORG],
    )
    await db(
      `insert into public.patients (id, organization_id, full_name, phone_e164)
       values ($1, $2, 'Bruna Permissões Teste', '+351912322001')`,
      [PATIENT, ORG],
    )
    // Atendimento da colega hoje às 10:00 (hora da clínica).
    await atAnyHour(ORG, () =>
      db(
        `insert into public.appointments (id, organization_id, patient_id, service_id,
         professional_user_id, starts_at, duration_min, charge_kind)
       values ($1, $2, $3, $4, $5,
         (((now() at time zone 'Europe/Lisbon')::date + time '10:00') at time zone 'Europe/Lisbon'),
         60, 'courtesy')`,
        [APPOINTMENT, ORG, PATIENT, SERVICE, COLLEAGUE.userId],
      ),
    )
  })
  test.afterAll(cleanup)

  async function loginAs(page: Page, email: string) {
    await page.goto('/login')
    await page.locator('input[type="email"]').fill(email)
    await page.locator('input[type="password"]').fill(DEV_PASSWORD)
    await page.locator('button[type="submit"]').first().click()
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  }

  /** Abre a Nova venda com o paciente e o serviço escolhidos; espera o total aparecer. */
  async function openNewSale(page: Page) {
    await page.goto('/vendas')
    await page.getByRole('button', { name: ptPT.sales.new, exact: true }).first().click()
    const p = page.getByTestId('side-panel').last()
    await expect(p).toBeVisible()
    await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Bruna')
    await p.getByRole('button', { name: /Bruna Permissões Teste/ }).click()
    await p.getByLabel(sp.service, { exact: true }).selectOption({ label: 'Pilates Permissões' })
    await expect(p.getByTestId('sale-total')).toBeVisible({ timeout: 20_000 })
    return p
  }

  test('sem sales.first_paid a Nova venda não mostra "1ª parcela já paga"; o Administrador vê', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await loginAs(page, SELLER.email)
    let p = await openNewSale(page)
    await expect(p.getByRole('checkbox', { name: sp.firstPaid })).toHaveCount(0)
    await expect(p.getByText(sp.firstPaid, { exact: true })).toHaveCount(0)

    await page.context().clearCookies()
    await loginAs(page, OWNER.email)
    p = await openNewSale(page)
    await expect(p.getByRole('checkbox', { name: sp.firstPaid })).toBeVisible()
  })

  test('sem "Ver equipe" a agenda ainda mostra o nome da colega profissional', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await loginAs(page, DESK.email)
    await page.goto(`/agenda?v=day&d=${todayLisbon()}`)
    const card = page.getByTestId('appointment-card').filter({ hasText: 'Bruna' })
    await expect(card).toHaveAttribute('title', new RegExp(COLLEAGUE.fullName), {
      timeout: 20_000,
    })
    await expect(page.getByTestId('agenda-column-header').first()).toContainText(COLLEAGUE.fullName)
  })
})
