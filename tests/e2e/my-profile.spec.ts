// Meu perfil, menu do usuário e sessões ativas (1.8) contra o Supabase LOCAL com o seed.
// Só o primeiro teste mexe numa pessoa do seed (e a deixa como achou); os demais criam a
// própria clínica.
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'
import { totp } from './helpers/totp'

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const PROF_PT = '0a000000-0000-4000-8000-000000000003'
const T = ptPT.myProfile
const PATH = '/configuracoes/meu-perfil'

async function login(page: Page, email: string, password = DEV_PASSWORD) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.locator('button[type="submit"]').first().click()
  await expect(
    page
      .getByTestId('active-clinic-name')
      .or(page.getByTestId('topbar-clinic-name'))
      .filter({ visible: true }),
  ).toBeVisible()
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth)

async function openProfile(page: Page) {
  await page.getByTestId('sidebar-desktop').getByTestId('user-menu-trigger').click()
  await page.getByTestId('user-menu-profile').click()
  await expect(page).toHaveURL(new RegExp(`${PATH}$`))
  await expect(page.getByRole('heading', { level: 1, name: T.title })).toBeVisible()
}

test('prof.pt muda o nome preferido e a cor; o menu e as sessões mostram', async ({ page }) => {
  const [before] = await db<{ agenda_color: string }>(
    'select agenda_color from public.memberships where organization_id = $1 and user_id = $2',
    [ORG_PT, PROF_PT],
  )
  await db('delete from public.user_profiles where user_id = $1', [PROF_PT])
  try {
    await login(page, 'prof.pt@teste.local')
    await openProfile(page)
    // Sem permissão de Configurações: chega pelo menu do usuário e não vê o submenu.
    await expect(page.getByTestId('settings-nav')).toHaveCount(0)

    // Recusa e reenvia: o que foi digitado continua, inclusive numa seção recolhida.
    const preferred = page.getByLabel(T.fields.preferredName, { exact: true })
    await preferred.fill('Jô Terapeuta')
    await page.getByTestId('section-address').click()
    await page.getByLabel(T.fields.city, { exact: true }).fill('Lisboa')
    await page.getByTestId('section-address').click()
    await expect(page.getByLabel(T.fields.city, { exact: true })).toBeHidden()
    const phone = page.getByLabel(T.fields.phone, { exact: true })
    await phone.fill('12')
    await page.getByTestId('profile-save').click()
    await expect(page.getByText(T.errors.invalidPhone)).toBeVisible()
    await expect(preferred).toHaveValue('Jô Terapeuta')
    await expect(phone).toHaveValue('12')
    await phone.fill('912 345 678')
    await page.getByTestId('profile-save').click()
    await expect(page.getByTestId('profile-saved')).toBeVisible()
    await expect(page.getByTestId('sidebar-desktop').getByTestId('user-name')).toHaveText(
      'Jô Terapeuta',
    )

    await page.getByTestId('profile-tab-professional').click()
    await page.getByTestId('color-terracotta').click()
    await page.getByTestId('profile-save').click()
    await expect(page.getByTestId('profile-saved').filter({ visible: true })).toBeVisible()

    await page.getByTestId('profile-tab-preferences').click()
    await page.getByLabel(T.preferences.view, { exact: true }).selectOption('week')
    await page.getByLabel(T.preferences.panel, { exact: true }).selectOption('collapsed')
    await page.getByTestId('profile-save').click()
    await expect(page.getByTestId('profile-saved').filter({ visible: true })).toBeVisible()

    await page.reload()
    await expect(page.getByLabel(T.fields.phone, { exact: true })).toHaveValue('+351912345678')
    await page.getByTestId('profile-tab-professional').click()
    await expect(page.getByTestId('color-terracotta')).toHaveAttribute('data-state', 'on')
    await page.getByTestId('profile-tab-preferences').click()
    await expect(page.getByLabel(T.preferences.view, { exact: true })).toHaveValue('week')
    await expect(page.getByLabel(T.preferences.panel, { exact: true })).toHaveValue('collapsed')

    await page.getByTestId('profile-tab-security').click()
    const current = page.locator('[data-testid="session-row"][data-current="true"]')
    await expect(current).toHaveCount(1)
    await expect(current).toContainText(T.security.thisDevice)
    // O aparelho gravado é o do navegador, não o do servidor do app.
    await expect(current).toContainText('Chrome')

    const [row] = await db(
      `select p.preferred_name, p.city, m.agenda_color
         from public.user_profiles p
         join public.memberships m on m.user_id = p.user_id and m.organization_id = $1
        where p.user_id = $2`,
      [ORG_PT, PROF_PT],
    )
    expect(row).toEqual({
      preferred_name: 'Jô Terapeuta',
      city: 'Lisboa',
      agenda_color: 'terracotta',
    })
  } finally {
    await db('delete from public.user_profiles where user_id = $1', [PROF_PT])
    await db(
      `update public.memberships set agenda_color = $3, agenda_default_view = 'auto'
        where organization_id = $1 and user_id = $2`,
      [ORG_PT, PROF_PT, before.agenda_color],
    )
  }
})

const SESSIONS: TempMember = {
  userId: '0a000000-0000-4000-8000-000000001801',
  orgId: '0b000000-0000-4000-8000-000000001801',
  slug: 'clinica-sessoes',
  orgName: 'Clínica das Sessões',
  email: 'sessoes@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

test('encerrar uma sessão e encerrar todas derrubam os outros aparelhos', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000)
  await createTempMember(SESSIONS)
  const phone = await browser.newContext({ userAgent: IPHONE })
  const tablet = await browser.newContext()
  try {
    const other = await phone.newPage()
    await login(other, SESSIONS.email)
    await login(page, SESSIONS.email)
    await page.goto(PATH)
    await page.getByTestId('profile-tab-security').click()
    const rows = page.getByTestId('session-row')
    await expect(rows).toHaveCount(2)
    const iphone = rows.filter({ hasText: 'Safari em iOS' })
    await iphone.getByTestId('session-end').click()
    await expect(rows).toHaveCount(1)
    await other.goto(PATH)
    await expect(other).toHaveURL(/\/login/)

    const third = await tablet.newPage()
    await login(third, SESSIONS.email)
    await page.reload()
    await page.getByTestId('profile-tab-security').click()
    await expect(rows).toHaveCount(2)
    await page.getByTestId('sessions-end-all').click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toHaveAttribute('data-current', 'true')
    await third.goto(PATH)
    await expect(third).toHaveURL(/\/login/)
    // Este aparelho continua dentro.
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`${PATH}$`))

    const [logged] = await db<{ n: number }>(
      `select count(*)::int as n from app.audit_log
        where organization_id = $1 and action = 'session_ended' and actor_user_id = $2`,
      [SESSIONS.orgId, SESSIONS.userId],
    )
    expect(logged.n).toBe(2)
  } finally {
    await phone.close()
    await tablet.close()
    await removeTempMember(SESSIONS)
  }
})

const TEAM: TempMember = {
  userId: '0a000000-0000-4000-8000-000000001802',
  orgId: '0b000000-0000-4000-8000-000000001802',
  slug: 'clinica-cores',
  orgName: 'Clínica das Cores',
  email: 'cores.admin@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}
const COLLEAGUE: TempMember = {
  userId: '0a000000-0000-4000-8000-000000001803',
  orgId: '0b000000-0000-4000-8000-000000001803',
  slug: 'clinica-cores-outra',
  orgName: 'Clínica da Colega',
  email: 'cores.colega@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

test('na Equipe: dados profissionais, cor repetida avisa e permite, convite mostra a cor', async ({
  page,
}) => {
  await createTempMember(TEAM)
  await createTempMember(COLLEAGUE)
  await db('update public.organizations set max_users = 5 where id = $1', [TEAM.orgId])
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'health_professional', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.name = 'Profissional'`,
    [TEAM.orgId, COLLEAGUE.userId],
  )
  try {
    await login(page, TEAM.email)
    await page.goto('/configuracoes/equipe')
    const row = page.getByTestId('team-row').filter({ hasText: COLLEAGUE.email })
    await expect(row.getByTestId('agenda-color-dot')).toHaveAttribute('data-color', 'blue')

    await row.getByTestId('team-edit').click()
    const panel = page.getByTestId('side-panel')
    await expect(panel.getByTestId('color-repeated')).toHaveCount(0)
    await expect(panel.getByTestId('color-used-petrol')).toBeVisible()
    await panel.getByLabel(ptPT.team.fields.council, { exact: true }).fill('Ordem dos Psicólogos')
    await panel.getByLabel(ptPT.team.fields.councilNumber, { exact: true }).fill('12345')
    await panel.getByLabel(ptPT.team.fields.specialty, { exact: true }).fill('Psicologia')
    await panel.getByTestId('color-petrol').click()
    await expect(panel.getByTestId('color-repeated')).toHaveText(ptPT.agendaColors.repeated)
    await panel.getByRole('button', { name: ptPT.team.edit.save, exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(row.getByTestId('agenda-color-dot')).toHaveAttribute('data-color', 'petrol')
    const [saved] = await db(
      `select council, council_number, specialty, agenda_color from public.memberships
        where organization_id = $1 and user_id = $2`,
      [TEAM.orgId, COLLEAGUE.userId],
    )
    expect(saved).toEqual({
      council: 'Ordem dos Psicólogos',
      council_number: '12345',
      specialty: 'Psicologia',
      agenda_color: 'petrol',
    })

    // A pessoa muda a cor em Meu perfil com o painel aberto: salvar sem tocar na cor a mantém.
    await row.getByTestId('team-edit').click()
    await expect(panel).toBeVisible()
    await db(
      `update public.memberships set agenda_color = 'green'
        where organization_id = $1 and user_id = $2`,
      [TEAM.orgId, COLLEAGUE.userId],
    )
    await panel.getByLabel(ptPT.team.fields.specialty, { exact: true }).fill('Psicologia clínica')
    await panel.getByRole('button', { name: ptPT.team.edit.save, exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(row.getByTestId('agenda-color-dot')).toHaveAttribute('data-color', 'green')

    await page.getByTestId('team-invite').click()
    await expect(panel.getByTestId('invite-color')).toHaveCount(0)
    await panel.getByTestId('type-health_professional').click()
    await expect(panel.getByTestId('invite-color')).toContainText(ptPT.team.invite.colorUnused)
    await expect(panel.getByTestId('agenda-color-dot')).toHaveAttribute('data-color', 'blue')
  } finally {
    await removeTempMember(TEAM)
    await removeTempMember(COLLEAGUE)
  }
})

const SIZES: TempMember = {
  userId: '0a000000-0000-4000-8000-000000001804',
  orgId: '0b000000-0000-4000-8000-000000001804',
  slug: 'clinica-tamanhos-perfil',
  orgName: 'Clínica dos Tamanhos',
  email: 'tamanhos.perfil@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional',
  fullName: 'Maria da Conceição Albuquerque de Vasconcelos e Sousa',
}

test('menu do usuário, Ajuda e suporte e Meu perfil em 390, 834 e 1440 px', async ({ page }) => {
  test.setTimeout(120_000)
  await createTempMember(SIZES)
  try {
    await page.setViewportSize({ width: 390, height: 800 })
    await login(page, SIZES.email)
    await page.getByRole('button', { name: ptPT.shell.openMenu }).click()
    const drawer = page.getByTestId('drawer')
    await drawer.getByTestId('user-menu-trigger').click()
    await page.getByTestId('user-menu-support').click()
    const help = page.getByTestId('support-dialog')
    await expect(help.getByTestId('support-email')).toContainText('suporte@teste.local')
    await expect(help.getByTestId('support-whatsapp').getByRole('link')).toHaveAttribute(
      'href',
      'https://wa.me/351912000000',
    )
    await page.keyboard.press('Escape')
    await expect(help).toHaveCount(0)
    await drawer.getByTestId('user-menu-trigger').click()
    await page.getByTestId('user-menu-profile').click()
    await expect(page).toHaveURL(new RegExp(`${PATH}$`))
    await expect(drawer).toHaveCount(0)

    for (const [width, height] of [
      [390, 800],
      [834, 1100],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height })
      for (const tab of ['data', 'professional', 'preferences', 'security']) {
        await page.getByTestId(`profile-tab-${tab}`).click()
        await expect.poll(() => pageWidth(page), `${tab} em ${width}`).toBeLessThanOrEqual(width)
      }
      await page.getByTestId('profile-tab-professional').click()
      if (width < 1101) {
        await expect
          .poll(async () => (await page.getByTestId('color-pink').boundingBox())!.height)
          .toBeGreaterThanOrEqual(43.5)
        await expect
          .poll(async () => (await page.getByTestId('profile-save').boundingBox())!.height)
          .toBeGreaterThanOrEqual(43.5)
      }
    }

    // No menu de ícones (tablet) o avatar abre o mesmo menu.
    await page.setViewportSize({ width: 834, height: 1100 })
    await page.getByTestId('sidebar-desktop').getByTestId('user-menu-rail').click()
    await expect(page.getByTestId('user-menu-profile')).toBeVisible()
  } finally {
    await removeTempMember(SIZES)
  }
})

const NEW_PASSWORD = 'nova-senha-local-456'

/** Envelhece as sessões da pessoa: o Auth passa a exigir reautenticação para trocar a senha. */
const ageSessions = (userId: string) =>
  db(`update auth.sessions set created_at = now() - interval '3 days' where user_id = $1`, [userId])

const sessionIds = async (userId: string) =>
  (await db<{ id: string }>('select id from auth.sessions where user_id = $1', [userId])).map(
    (r) => r.id,
  )

async function openSecurity(page: Page) {
  await page.goto(PATH)
  await page.getByTestId('profile-tab-security').click()
  await page.getByTestId('password-change').click()
}

async function submitPassword(page: Page, current: string, next: string, code?: string) {
  const form = page.getByTestId('password-form')
  await form.getByLabel(T.password.current, { exact: true }).fill(current)
  await form.getByLabel(T.password.new, { exact: true }).fill(next)
  await form.getByLabel(T.password.confirm, { exact: true }).fill(next)
  if (code) await form.getByLabel(T.password.code, { exact: true }).fill(code)
  await form.getByRole('button', { name: T.password.submit, exact: true }).click()
}

const PASSWORD: TempMember = {
  userId: '0a000000-0000-4000-8000-000000001805',
  orgId: '0b000000-0000-4000-8000-000000001805',
  slug: 'clinica-senha',
  orgName: 'Clínica da Senha',
  email: 'troca.senha@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

test('trocar a senha com sessão de mais de 24 h, na aba Segurança', async ({ page, browser }) => {
  test.setTimeout(90_000)
  await createTempMember(PASSWORD)
  const elsewhere = await browser.newContext()
  try {
    const other = await elsewhere.newPage()
    await login(other, PASSWORD.email)
    await login(page, PASSWORD.email)
    await ageSessions(PASSWORD.userId)
    const old = await sessionIds(PASSWORD.userId)

    // O caminho antigo (só definir a senha) é recusado com a sessão envelhecida.
    await page.goto('/auth/set-password')
    await page.locator('input[name="password"]').fill(NEW_PASSWORD)
    await page.locator('button[type="submit"]').click()
    await expect(page.getByTestId('set-password-error')).toBeVisible()

    await openSecurity(page)
    await submitPassword(page, 'senha-errada-123', NEW_PASSWORD)
    await expect(page.getByTestId('password-error')).toHaveText(T.errors.wrongPassword)
    const [failed] = await db<{ n: number }>(
      `select count(*)::int as n from app.audit_log
        where organization_id = $1 and action = 'login_failed'`,
      [PASSWORD.orgId],
    )
    expect(failed.n).toBe(1)
    await submitPassword(page, DEV_PASSWORD, DEV_PASSWORD)
    await expect(page.getByTestId('password-form').getByText(T.errors.samePassword)).toBeVisible()
    // As tentativas recusadas não deixam sessão sobrando.
    expect((await sessionIds(PASSWORD.userId)).sort()).toEqual([...old].sort())

    await submitPassword(page, DEV_PASSWORD, NEW_PASSWORD)
    await expect(page.getByTestId('password-saved')).toHaveText(T.password.saved)
    const rows = page.getByTestId('session-row')
    await expect(rows).toHaveCount(1)
    await expect(rows).toHaveAttribute('data-current', 'true')
    const after = await sessionIds(PASSWORD.userId)
    expect(after).toHaveLength(1)
    expect(old).not.toContain(after[0])

    // Este aparelho continua dentro; o outro saiu; a senha nova entra.
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`${PATH}$`))
    await other.goto(PATH)
    await expect(other).toHaveURL(/\/login/)
    await login(other, PASSWORD.email, NEW_PASSWORD)

    const logged = await db<{ action: string; n: number }>(
      `select action, count(*)::int as n from app.audit_log
        where organization_id = $1 and actor_user_id = $2 and entity = 'auth.session'
        group by action order by action`,
      [PASSWORD.orgId, PASSWORD.userId],
    )
    // Três entradas pela tela de login; a conferência da senha não vira "login".
    expect(logged).toEqual([
      { action: 'login', n: 3 },
      { action: 'password_changed', n: 1 },
    ])
    // A falha de senha atual não leva ator (como no login), por isso foi contada à parte.
  } finally {
    await elsewhere.close()
    await removeTempMember(PASSWORD)
  }
})

const PASSWORD_MFA: TempMember = {
  userId: '0a000000-0000-4000-8000-000000001806',
  orgId: '0b000000-0000-4000-8000-000000001806',
  slug: 'clinica-senha-mfa',
  orgName: 'Clínica do Segundo Fator',
  email: 'senha.mfa@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

test('com segundo fator e navegador em aal1, a troca não derruba nem rebaixa a sessão', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000)
  await createTempMember(PASSWORD_MFA)
  await db(`insert into public.platform_admins (user_id, reason) values ($1, 'teste E2E')`, [
    PASSWORD_MFA.userId,
  ])
  const enrolment = await browser.newContext()
  try {
    // O fator é cadastrado em outro navegador; o deste teste entra só com a senha (aal1).
    const setup = await enrolment.newPage()
    await login(setup, PASSWORD_MFA.email)
    await setup.goto('/admin')
    await expect(setup).toHaveURL(/\/admin\/mfa$/)
    const secret = (await setup.getByTestId('mfa-secret').textContent())?.trim() ?? ''
    await setup.getByLabel(ptBR.admin.mfa.code).fill(totp(secret))
    await setup.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
    await expect(setup).toHaveURL(/\/admin$/)

    await login(page, PASSWORD_MFA.email)
    await ageSessions(PASSWORD_MFA.userId)

    // Encerrar todas em aal1: recusado no servidor.
    await page.goto(PATH)
    await page.getByTestId('profile-tab-security').click()
    await page.getByTestId('sessions-end-all').click()
    await expect(page.getByText(T.errors.mfaRequired)).toBeVisible()
    await expect(page.getByTestId('session-row')).toHaveCount(2)

    await page.getByTestId('password-change').click()
    await submitPassword(page, DEV_PASSWORD, NEW_PASSWORD, '000000')
    await expect(page.getByTestId('password-error')).toHaveText(T.errors.invalidCode)

    // Código aceito e troca recusada pelo Auth (mais de 72 bytes): continua dentro.
    await submitPassword(page, DEV_PASSWORD, `a1${'é'.repeat(50)}`, totp(secret))
    // O texto novo (e não o do envio anterior) mostra que a resposta chegou.
    await expect(page.getByTestId('password-error')).toHaveText(T.errors.generic)
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`${PATH}$`))

    await page.getByTestId('profile-tab-security').click()
    await page.getByTestId('password-change').click()
    await submitPassword(page, DEV_PASSWORD, NEW_PASSWORD, totp(secret))
    await expect(page.getByTestId('password-saved')).toBeVisible()

    // A sessão nova está em dois fatores: /admin abre direto.
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin$/)
  } finally {
    await enrolment.close()
    await db('delete from public.platform_admins where user_id = $1', [PASSWORD_MFA.userId])
    await removeTempMember(PASSWORD_MFA)
  }
})
