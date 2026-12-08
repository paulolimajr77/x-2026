// Perfis de acesso (1.7) contra o Supabase LOCAL (ver login.spec.ts). Usa clínica e pessoas
// próprias, apagadas no fim: nenhum usuário do seed muda.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { Client } from 'pg'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { DB_URL, db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
  type TempPerson,
} from './helpers/temp-member'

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

async function addToClinic(m: TempMember, roleName: string, clinic = OWNER.orgId) {
  await createTempMember(m)
  await db('delete from public.organizations where id = $1', [m.orgId])
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid,
       case when r.audience = 'health_professional' then r.audience else 'administrative' end,
       'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.name = $3`,
    [clinic, m.userId, roleName],
  )
}

async function sqlRole(name: string, keys: string[]) {
  const [{ id }] = await db<{ id: string }>(
    'insert into public.roles (organization_id, name) values ($1, $2) returning id',
    [OWNER.orgId, name],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select $1, $2, k, case when c.has_scope then 'team' end
       from unnest($3::text[]) k join public.permission_catalog c on c.key = k`,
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
  await expect(area(page, 'agenda').getByTestId('area-badge')).toHaveText('2 de 10')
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
    'patients.view:team',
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

// 1.6-fix2: ver os perfis de acesso é só do Administrador(a); a antiga roles_view não vale mais.
test('quem só tem a antiga permissão de ver perfis não os vê: sem item, sem aba, sem página', async ({
  page,
}) => {
  const only = await sqlRole('Só consulta', [
    'clinic_settings.team_view',
    'clinic_settings.roles_view',
  ])
  await addToClinic(OTHER, 'Só consulta')
  await login(page, OTHER.email)
  await page.goto('/configuracoes/equipe')
  await expect(page).toHaveURL(/\/configuracoes\/equipe$/)
  await expect(page.getByTestId('settings-nav-team').first()).toBeVisible()
  await expect(page.getByTestId('settings-nav-roles')).toHaveCount(0)
  await expect(page.getByTestId('team-tab-roles')).toHaveCount(0)
  expect((await page.goto(LIST))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/novo`))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/${only}`))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/${await roleId('Recepção')}`))?.status()).toBe(404)
})

test('só o administrador vê e altera: quem tem a antiga permissão de editar perfis recebe 404', async ({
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
  expect((await page.goto(LIST))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/novo`))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/novo?from=${await roleId('Recepção')}`))?.status()).toBe(404)
  expect((await page.goto(`${LIST}/${await roleId('Gestor de perfis')}`))?.status()).toBe(404)
})

test('as antigas permissões de perfis e de gerenciar equipe saem da matriz e da cópia, sem apagar o que existe', async ({
  page,
}) => {
  await login(page, OWNER.email)
  await page.goto(`${LIST}/${await roleId('Gestor de perfis')}`)
  await openArea(page, 'clinic_settings')
  for (const off of ['roles_view', 'roles_edit', 'team_manage']) {
    await expect(row(page, `clinic_settings.${off}`)).toHaveCount(0)
  }
  await expect(area(page, 'clinic_settings').getByTestId('area-badge')).toHaveText(T.noAccess)
  await toggle(page, 'clinic_settings.team_view').click()
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  // As chaves antigas continuam no perfil (nada se apaga), sem efeito.
  expect(await grantsOf('Gestor de perfis')).toEqual([
    'clinic_settings.roles_edit',
    'clinic_settings.roles_view',
    'clinic_settings.team_view',
  ])

  await page.goto(`${LIST}/novo?from=${await roleId('Gestor de perfis')}`)
  await expect(page.getByTestId('role-copy-notice')).toBeVisible()
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
  expect(await grantsOf(`Gestor de perfis ${T.copySuffix}`)).toEqual(['clinic_settings.team_view'])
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

// 1.7b: "Para quem é". Clínica própria, com uma profissional de saúde no perfil "Profissional".
const AUDIENCE_OWNER: TempMember = {
  userId: 'e17b0000-0000-4000-8000-000000000001',
  orgId: 'e17b0000-0000-4000-8000-00000000000a',
  slug: 'e2e-perfis-publico',
  orgName: 'Clínica do Público',
  email: 'dona.publico@teste17b.local',
  password: PASSWORD,
  role: 'admin',
}
const HEALTH: TempPerson = {
  userId: 'e17b0000-0000-4000-8000-000000000002',
  orgId: AUDIENCE_OWNER.orgId,
  email: 'saude.publico@teste17b.local',
  password: PASSWORD,
  role: 'Profissional',
}

test.describe('perfil de acesso diz para quem é', () => {
  test.beforeAll(async () => {
    await createTempMember(AUDIENCE_OWNER)
    await db('update public.organizations set max_users = 10 where id = $1', [AUDIENCE_OWNER.orgId])
    await addTempPerson(HEALTH)
  })
  test.afterAll(async () => {
    await removeTempMember(HEALTH)
    await removeTempMember(AUDIENCE_OWNER)
  })

  const audienceOf = async (name: string) =>
    (
      await db<{ audience: string }>(
        'select audience from public.roles where organization_id = $1 and name = $2',
        [AUDIENCE_OWNER.orgId, name],
      )
    )[0]?.audience
  const radio = (page: Page, value: string) => page.getByTestId(`audience-${value}`)

  test('o convite e a edição filtram pelo tipo; perfil em uso não muda de público', async ({
    page,
  }) => {
    await login(page, AUDIENCE_OWNER.email)
    await page.goto(LIST)
    await expect(card(page, 'Profissional').getByTestId('role-card-audience')).toHaveText(
      T.audience.health_professional,
    )
    await expect(card(page, 'Administrador(a)').getByTestId('role-card-audience')).toHaveText(
      T.audience.both,
    )
    await card(page, 'Administrador(a)').click()
    await expect(radio(page, 'both')).toBeChecked()
    for (const value of ['administrative', 'health_professional', 'both'])
      await expect(radio(page, value)).toBeDisabled()

    await page.goto(`${LIST}/novo`)
    await expect(radio(page, 'both')).toBeChecked()
    await nameField(page).fill('Recepção')
    await radio(page, 'administrative').click()
    await expect(page.getByText(T.fields.audienceHint)).toBeVisible()
    await page.getByTestId('role-save').click()
    await expect(card(page, 'Recepção').getByTestId('role-card-audience')).toHaveText(
      T.audience.administrative,
    )
    expect(await audienceOf('Recepção')).toBe('administrative')

    // Convite: o tipo vem antes e a lista já chega filtrada.
    await page.goto('/configuracoes/equipe')
    await page.getByTestId('team-invite').click()
    const panel = page.getByTestId('side-panel')
    const role = panel.getByLabel(ptPT.team.fields.role, { exact: true })
    const option = (name: string) => role.locator('option', { hasText: name })
    await panel.getByTestId('type-health_professional').check()
    await expect(option('Profissional')).toHaveCount(1)
    await expect(option('Administrador(a)')).toHaveCount(1)
    await expect(option('Recepção')).toHaveCount(0)
    await panel.getByTestId('type-administrative').check()
    await expect(option('Recepção')).toHaveCount(1)
    await expect(option('Profissional')).toHaveCount(0)

    // Trocar o tipo limpa o perfil que deixou de servir e diz qual era.
    await role.selectOption({ label: 'Recepção' })
    await panel.getByTestId('type-health_professional').check()
    await expect(role).toHaveValue('')
    await expect(panel.getByTestId('role-type-mismatch')).toHaveText(
      ptPT.team.fields.roleMismatch
        .replace('{name}', 'Recepção')
        .replace('{type}', ptPT.team.collaborator.health_professional.label),
    )
    await role.selectOption({ label: 'Profissional' })
    await expect(panel.getByTestId('role-type-mismatch')).toHaveCount(0)

    // Edição de membro: o mesmo filtro, e grava depois de escolher outro.
    await page.goto('/configuracoes/equipe')
    await page
      .getByTestId('team-row')
      .filter({ hasText: HEALTH.email })
      .getByTestId('team-edit')
      .click()
    await panel.getByTestId('type-administrative').check()
    await expect(role).toHaveValue('')
    await expect(panel.getByTestId('role-type-mismatch')).toBeVisible()
    await role.selectOption({ label: 'Recepção' })
    await panel.getByTestId('type-health_professional').check()
    await role.selectOption({ label: 'Profissional' })
    await panel.getByRole('button', { name: ptPT.team.edit.save, exact: true }).click()
    await expect(panel).toHaveCount(0)

    // "Profissional" está em uso por uma profissional de saúde.
    await page.goto(LIST)
    await card(page, 'Profissional').click()
    await radio(page, 'administrative').click()
    await page.getByTestId('role-save').click()
    await expect(page.getByTestId('role-error')).toContainText('Há 1 pessoa com este perfil')
    await expect(radio(page, 'administrative')).toBeChecked()
    expect(await audienceOf('Profissional')).toBe('health_professional')
    await radio(page, 'both').click()
    await page.getByTestId('role-save').click()
    await expect(page.getByTestId('roles-message')).toHaveText(T.done.saved)
    expect(await audienceOf('Profissional')).toBe('both')
  })

  // Duas transações ao mesmo tempo: o vínculo novo e a troca de público não se cruzam.
  test('vincular e estreitar o público ao mesmo tempo: o segundo espera e é recusado', async () => {
    const [{ id: roleIdValue }] = await db<{ id: string }>(
      `insert into public.roles (organization_id, name) values ($1, 'Corrida') returning id`,
      [AUDIENCE_OWNER.orgId],
    )
    const link = `update public.memberships set role_id = $1
       where organization_id = $2 and user_id = $3`
    const narrow = `update public.roles set audience = 'administrative'
       where id = $1 and organization_id = $2`
    const race = async (
      first: [string, string[]],
      second: [string, string[]],
      expected: string,
    ) => {
      const a = new Client({ connectionString: DB_URL })
      const b = new Client({ connectionString: DB_URL })
      await a.connect()
      await b.connect()
      try {
        await a.query('begin')
        await a.query(...first)
        let done = false
        const pending = b.query(...second).then(
          () => 'ok',
          (e: Error) => e.message,
        )
        void pending.then(() => (done = true))
        await new Promise((r) => setTimeout(r, 700))
        expect(done).toBe(false)
        await a.query('commit')
        expect(await pending).toBe(expected)
      } finally {
        await a.end()
        await b.end()
      }
    }
    const linkArgs: [string, string[]] = [link, [roleIdValue, AUDIENCE_OWNER.orgId, HEALTH.userId]]
    const narrowArgs: [string, string[]] = [narrow, [roleIdValue, AUDIENCE_OWNER.orgId]]

    await race(linkArgs, narrowArgs, 'role_audience_in_use')

    await db(
      `update public.memberships m set role_id = r.id from public.roles r
        where r.organization_id = m.organization_id and r.name = 'Profissional'
          and m.organization_id = $1 and m.user_id = $2`,
      [AUDIENCE_OWNER.orgId, HEALTH.userId],
    )
    await race(narrowArgs, linkArgs, 'role_audience_mismatch')
  })
})
