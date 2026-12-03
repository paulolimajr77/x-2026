// Perfis de acesso (1.7) contra o Supabase LOCAL (ver login.spec.ts). Usa clínica e pessoas
// próprias, apagadas no fim: nenhum usuário do seed muda.
import { expect, test, type Browser, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

// Os testes mexem na mesma clínica e um continua o outro.
test.describe.configure({ mode: 'serial' })

const T = ptPT.roles
const P = ptPT.permissions
const PASSWORD = 'senha-dev-local-123'
const ORG_SEED_PT = '0b000000-0000-4000-8000-000000000002'
const LIST = '/configuracoes/perfis'

const OWNER: TempMember = {
  userId: 'e1700000-0000-4000-8000-000000000001',
  orgId: 'e1700000-0000-4000-8000-00000000000a',
  slug: 'e2e-perfis',
  orgName: 'Clínica dos Perfis',
  email: 'dona.perfis@teste170.local',
  password: PASSWORD,
  role: 'admin',
}
/** Pessoas que entram na clínica do dono (a clínica própria do helper é apagada em seguida). */
const person = (n: string, email: string): TempMember => ({
  userId: `e1700000-0000-4000-8000-00000000000${n}`,
  orgId: `e1700000-0000-4000-8000-0000000000b${n}`,
  slug: `e2e-perfis-${n}`,
  orgName: `Clínica de passagem ${n}`,
  email,
  password: PASSWORD,
  role: 'admin',
})
const STAFF = person('2', 'equipa.perfis@teste170.local')
const OTHER = person('3', 'consulta.perfis@teste170.local')

async function addToClinic(m: TempMember, roleName: string) {
  await createTempMember(m)
  await db('delete from public.organizations where id = $1', [m.orgId])
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'administrative', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.name = $3`,
    [OWNER.orgId, m.userId, roleName],
  )
}

async function sqlRole(name: string, keys: string[]) {
  const [{ id }] = await db<{ id: string }>(
    'insert into public.roles (organization_id, name) values ($1, $2) returning id',
    [OWNER.orgId, name],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key)
     select $1, $2, k from unnest($3::text[]) k`,
    [id, OWNER.orgId, keys],
  )
  return id
}

const roleId = async (name: string, org = OWNER.orgId) =>
  (
    await db<{ id: string }>(
      'select id from public.roles where organization_id = $1 and name = $2',
      [org, name],
    )
  )[0]?.id

const grantsOf = async (name: string) =>
  (
    await db<{ g: string }>(
      `select concat_ws(':', rp.permission_key, rp.scope, rp.level) as g
         from public.role_permissions rp
         join public.roles r on r.id = rp.role_id and r.organization_id = rp.organization_id
        where r.organization_id = $1 and r.name = $2 order by rp.permission_key`,
      [OWNER.orgId, name],
    )
  ).map((row) => row.g)

test.beforeAll(async () => {
  await createTempMember(OWNER)
  await db('update public.organizations set max_users = 20 where id = $1', [OWNER.orgId])
  await addToClinic(STAFF, 'Profissional')
})

test.afterAll(async () => {
  await removeTempMember(OWNER)
  await removeTempMember(STAFF)
  await removeTempMember(OTHER)
})

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

async function asUser(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage()
  await login(page, email)
  return page
}

const card = (page: Page, name: string) =>
  page.getByTestId('role-card').filter({ has: page.getByRole('heading', { name, exact: true }) })
const area = (page: Page, key: string) => page.getByTestId(`role-area-${key}`)
const openArea = async (page: Page, key: string) => {
  const trigger = area(page, key).locator('[data-slot="accordion-trigger"]')
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
}
const row = (page: Page, key: string) => page.getByTestId(`perm-${key}`)
const toggle = (page: Page, key: string) => row(page, key).getByRole('switch')
const nameField = (page: Page) => page.getByLabel(T.fields.name, { exact: true })
const more = (page: Page) => page.getByRole('button', { name: ptPT.shell.moreActions })

test('cria "Recepção", entrega a uma pessoa e ela passa a ver só Agenda e Pacientes', async ({
  page,
  browser,
}) => {
  await login(page, OWNER.email)
  // O endereço antigo da aba leva aos perfis, com o mesmo cabeçalho da aba Equipe.
  await page.goto('/configuracoes/equipe?tab=roles')
  await expect(page).toHaveURL(new RegExp(`${LIST}$`))
  await expect(page.getByRole('heading', { level: 1, name: ptPT.team.title })).toBeVisible()
  await page.goto('/configuracoes/equipe')
  await page.getByTestId('team-tab-roles').click()
  await expect(page).toHaveURL(new RegExp(`${LIST}$`))
  await expect(card(page, 'Profissional').getByTestId('role-card-members')).toHaveText('1 pessoa')
  await expect(card(page, 'Administrador(a)').getByTestId('role-card-areas')).toHaveText(
    '12 de 12 áreas',
  )

  await page.getByTestId('roles-new').click()
  await nameField(page).fill('Recepção')
  await page.getByLabel(T.fields.description, { exact: true }).fill('Balcão')
  await expect(page.getByText('6/280')).toBeVisible()

  // Dependência: criar marcações só depois de ver a agenda.
  await expect(toggle(page, 'agenda.create')).toBeDisabled()
  await expect(row(page, 'agenda.create')).toContainText(
    T.lock.dependency.replace('{names}', P.agenda.view),
  )
  await toggle(page, 'agenda.view').click()
  await toggle(page, 'agenda.create').click()
  await expect(area(page, 'agenda').getByTestId('area-badge')).toHaveText('2 de 8')
  await openArea(page, 'patients')
  await page.getByRole('switch', { name: P.patients.view, exact: true }).click()
  await page.getByRole('switch', { name: P.patients.create, exact: true }).click()
  await expect(page.getByTestId('role-areas-count')).toHaveText('2 de 12 áreas com acesso')

  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  await expect(card(page, 'Recepção').getByTestId('role-card-areas')).toHaveText('2 de 12 áreas')
  await expect(card(page, 'Recepção').getByTestId('role-card-members')).toHaveText('Ninguém usa')
  expect(await grantsOf('Recepção')).toEqual([
    'agenda.create:team',
    'agenda.view:team',
    'patients.create',
    'patients.view',
  ])

  await page.goto('/configuracoes/equipe')
  await page
    .getByTestId('team-row')
    .filter({ hasText: STAFF.email })
    .getByTestId('team-edit')
    .click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.team.fields.role, { exact: true }).selectOption({ label: 'Recepção' })
  await panel.getByRole('button', { name: ptPT.team.edit.save }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  const staff = await asUser(browser, STAFF.email)
  await expect(staff.getByTestId('nav-agenda')).toBeVisible()
  await expect(staff.getByTestId('nav-patients')).toBeVisible()
  await expect(staff.getByTestId('nav-finance')).toHaveCount(0)
  expect((await staff.goto(LIST))?.status()).toBe(404)
  await staff.context().close()
})

test('recusa mantém a matriz; corrigir só o nome e reenviar grava o que estava escolhido', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto(`${LIST}/novo`)
  await nameField(page).fill('Profissional') // nome repetido
  await toggle(page, 'agenda.view').click()
  await page
    .getByTestId('scope-agenda.view')
    .getByRole('radio', { name: ptPT.permissionScopes.own })
    .click()
  await page
    .getByTestId('level-agenda.change_status')
    .getByRole('radio', { name: ptPT.permissionLevels.via_record })
    .click()
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('role-error')).toHaveText(T.errors.nameTaken)
  await expect(nameField(page)).toHaveValue('Profissional')
  await expect(toggle(page, 'agenda.view')).toBeChecked()
  await expect(
    page.getByTestId('scope-agenda.view').getByRole('radio', { name: ptPT.permissionScopes.own }),
  ).toBeChecked()

  await nameField(page).fill('Estagiário')
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  expect(await grantsOf('Estagiário')).toEqual([
    'agenda.change_status:own:via_record',
    'agenda.view:own',
  ])

  // Alterar o perfil: desligar a agenda leva junto a situação da consulta.
  await card(page, 'Estagiário').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    T.editTitle.replace('{name}', 'Estagiário'),
  )
  await toggle(page, 'agenda.view').click()
  await expect(area(page, 'agenda').getByTestId('area-badge')).toHaveText(T.noAccess)
  await openArea(page, 'leads')
  await toggle(page, 'leads.view').click()
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  expect(await grantsOf('Estagiário')).toEqual(['leads.view'])
})

test('duplicar, excluir com confirmação e recusa de perfil em uso', async ({ page }) => {
  await login(page, OWNER.email)
  await page.goto(LIST)
  await card(page, 'Profissional').click()
  await more(page).click()
  await page.getByRole('menuitem', { name: T.actions.duplicate }).click()
  await expect(page).toHaveURL(/\/perfis\/novo\?from=/)
  await expect(nameField(page)).toHaveValue(`Profissional ${T.copySuffix}`)
  await expect(page.getByTestId('role-copy-notice')).toBeVisible()
  await page.getByTestId('role-save').click()
  const copy = `Profissional ${T.copySuffix}`
  await expect(card(page, copy).getByTestId('role-card-areas')).toHaveText('4 de 12 áreas')
  expect(await grantsOf(copy)).toEqual(await grantsOf('Profissional'))

  await card(page, copy).click()
  await more(page).click()
  await page.getByRole('menuitem', { name: T.actions.delete }).click()
  await page
    .getByTestId('role-delete-dialog')
    .getByRole('button', { name: ptPT.shell.cancel })
    .click()
  await expect(page.getByTestId('role-delete-dialog')).toHaveCount(0)
  expect(await roleId(copy)).toBeDefined()
  await more(page).click()
  await page.getByRole('menuitem', { name: T.actions.delete }).click()
  await page.getByTestId('role-delete-confirm').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.deleted)
  await expect(card(page, copy)).toHaveCount(0)
  expect(await roleId(copy)).toBeUndefined()

  await card(page, 'Recepção').click()
  await more(page).click()
  await page.getByRole('menuitem', { name: T.actions.delete }).click()
  await page.getByTestId('role-delete-confirm').click()
  await expect(page.getByTestId('role-delete-error')).toHaveText(T.errors.roleInUse)
  expect(await roleId('Recepção')).toBeDefined()
})

test('perfil protegido abre só para leitura; perfil de outra clínica não existe', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto(LIST)
  await card(page, 'Administrador(a)').click()
  await expect(page.getByTestId('role-readonly')).toHaveText(T.protectedNotice)
  await expect(page.getByTestId('role-save')).toHaveCount(0)
  await expect(nameField(page)).toBeDisabled()
  await expect(toggle(page, 'agenda.view')).toBeChecked()
  await expect(toggle(page, 'agenda.view')).toBeDisabled()
  await expect(page.getByTestId('role-areas-count')).toHaveText('12 de 12 áreas com acesso')
  await more(page).click()
  await expect(page.getByRole('menuitem')).toHaveCount(1)

  const foreign = await roleId('Profissional', ORG_SEED_PT)
  expect((await page.goto(`${LIST}/${foreign}`))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/novo?from=${foreign}`))?.status()).toBe(404)
})

test('quem só pode ver os perfis consulta tudo e não grava', async ({ page }) => {
  await sqlRole('Só consulta', ['clinic_settings.roles_view'])
  await addToClinic(OTHER, 'Só consulta')
  await login(page, OTHER.email)
  await page.goto('/configuracoes/equipe')
  await expect(page).toHaveURL(new RegExp(`${LIST}$`))
  await expect(page.getByTestId('settings-nav-roles').first()).toBeVisible()
  await expect(page.getByTestId('settings-nav-team')).toHaveCount(0)
  await expect(page.getByTestId('roles-new')).toHaveCount(0)
  expect((await page.goto(`${LIST}/novo`))?.status()).toBe(404)
  await page.goto(LIST)
  await card(page, 'Recepção').click()
  await expect(page.getByTestId('role-readonly')).toHaveText(T.readOnlyNotice)
  await expect(page.getByTestId('role-save')).toHaveCount(0)
  await expect(more(page)).toHaveCount(0)
  await expect(toggle(page, 'agenda.view')).toBeDisabled()
})

test('só o administrador altera: quem tem a antiga permissão de editar perfis só consulta', async ({
  page,
}) => {
  await sqlRole('Gestor de perfis', ['clinic_settings.roles_view', 'clinic_settings.roles_edit'])
  await db(
    `update public.memberships set role_id = (select id from public.roles
        where organization_id = $1 and name = 'Gestor de perfis')
      where organization_id = $1 and user_id = $2`,
    [OWNER.orgId, OTHER.userId],
  )
  await login(page, OTHER.email)
  await page.goto(LIST)
  await expect(card(page, 'Recepção')).toBeVisible()
  await expect(page.getByTestId('roles-new')).toHaveCount(0)
  expect((await page.goto(`${LIST}/novo`))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/novo?from=${await roleId('Recepção')}`))?.status()).toBe(404)
  await page.goto(`${LIST}/${await roleId('Gestor de perfis')}`)
  await expect(page.getByTestId('role-readonly')).toHaveText(T.readOnlyNotice)
  await expect(page.getByTestId('role-save')).toHaveCount(0)
  await expect(more(page)).toHaveCount(0)
})

test('a antiga permissão de editar perfis sai da matriz e da cópia, sem apagar o que existe', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto(`${LIST}/${await roleId('Gestor de perfis')}`)
  await openArea(page, 'clinic_settings')
  await expect(toggle(page, 'clinic_settings.roles_view')).toBeChecked()
  await expect(row(page, 'clinic_settings.roles_edit')).toHaveCount(0)
  await expect(area(page, 'clinic_settings').getByTestId('area-badge')).toHaveText('1 de 17')
  // O administrador concede qualquer restrita.
  await toggle(page, 'clinic_settings.team_view').click()
  await toggle(page, 'clinic_settings.team_manage').click()
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  expect(await grantsOf('Gestor de perfis')).toEqual([
    'clinic_settings.roles_edit',
    'clinic_settings.roles_view',
    'clinic_settings.team_manage',
    'clinic_settings.team_view',
  ])

  await page.goto(`${LIST}/novo?from=${await roleId('Gestor de perfis')}`)
  await expect(page.getByTestId('role-copy-notice')).toBeVisible()
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  expect(await grantsOf(`Gestor de perfis ${T.copySuffix}`)).toEqual([
    'clinic_settings.roles_view',
    'clinic_settings.team_manage',
    'clinic_settings.team_view',
  ])
})

test('tablet e celular: sem rolagem horizontal com nome longo; alvos de 44 px', async ({
  page,
}) => {
  const long = 'Perfil' + 'x'.repeat(74) // 80 letras, sem espaço para quebrar
  await sqlRole(long, ['patients.view'])
  await login(page, OWNER.email)
  const noOverflow = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0)
  const tall = async (locator: ReturnType<Page['locator']>) =>
    expect((await locator.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  for (const width of [834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(LIST)
    await expect(card(page, long)).toBeVisible()
    await noOverflow()
    await card(page, long).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText(long)
    await noOverflow()
    await toggle(page, 'agenda.view').click()
    await openArea(page, 'clinic_settings')
    await noOverflow()
    await tall(page.getByTestId('role-save'))
    await tall(more(page))
    await tall(area(page, 'agenda').locator('[data-slot="accordion-trigger"]'))
    for (const radio of await page
      .getByTestId('level-agenda.change_status')
      .getByRole('radio')
      .all())
      await tall(radio)
    await more(page).click()
    await page.getByRole('menuitem', { name: T.actions.delete }).click()
    await expect(page.getByTestId('role-delete-dialog')).toContainText(long)
    await noOverflow()
    await page.keyboard.press('Escape')
  }
})
