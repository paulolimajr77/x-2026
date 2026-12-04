// Equipe e perfis só com o Administrador(a) (1.6-fix2) contra o Supabase LOCAL com o seed.
// Clínica e pessoas próprias, apagadas no fim: nenhum usuário do seed muda.
//  - "Recepção" (ver e gerenciar equipe, ver e editar perfis: as chaves antigas) só vê a lista;
//  - o Administrador(a) não troca o próprio perfil (campo travado), mas marca o próprio tipo;
//  - o Administrador(a) edita outra pessoa normalmente.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
  type TempPerson,
} from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const T = ptPT.team
const PASSWORD = 'senha-dev-local-123'
const ADMIN: TempMember = {
  userId: 'e1520000-0000-4000-8000-000000000001',
  orgId: 'e1520000-0000-4000-8000-00000000000a',
  slug: 'e2e-equipe-admin',
  orgName: 'Clínica da Equipe',
  email: 'admin.equipe@teste152.local',
  password: PASSWORD,
  role: 'admin',
}
const RECEPTION: TempPerson = {
  userId: 'e1520000-0000-4000-8000-000000000002',
  orgId: ADMIN.orgId,
  email: 'recepcao.equipe@teste152.local',
  password: PASSWORD,
  role: 'Recepção',
}
const STAFF: TempPerson = {
  userId: 'e1520000-0000-4000-8000-000000000003',
  orgId: ADMIN.orgId,
  email: 'profissional.equipe@teste152.local',
  password: PASSWORD,
  role: 'Profissional',
  collaboratorType: 'health_professional',
}

test.beforeAll(async () => {
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ADMIN.orgId])
  const [{ id }] = await db<{ id: string }>(
    `insert into public.roles (organization_id, name) values ($1, 'Recepção') returning id`,
    [ADMIN.orgId],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key)
     select $1, $2, k from unnest($3::text[]) k`,
    [
      id,
      ADMIN.orgId,
      [
        'clinic_settings.team_view',
        'clinic_settings.team_manage',
        'clinic_settings.roles_view',
        'clinic_settings.roles_edit',
      ],
    ],
  )
  await addTempPerson(RECEPTION)
  await addTempPerson(STAFF)
})

test.afterAll(async () => {
  await removeTempMember(ADMIN)
  await removeTempMember(RECEPTION)
  await removeTempMember(STAFF)
})

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const rowOf = (page: Page, email: string) => page.getByTestId('team-row').filter({ hasText: email })

test('Recepção (com as chaves antigas) só vê a lista: sem convidar, editar nem Perfis de acesso', async ({
  page,
}) => {
  await login(page, RECEPTION.email)
  await page.goto('/configuracoes/equipe')
  await expect(page.getByTestId('team-row')).toHaveCount(3)
  await expect(rowOf(page, ADMIN.email)).toBeVisible()
  await expect(page.getByTestId('team-invite')).toHaveCount(0)
  await expect(page.getByTestId('team-edit')).toHaveCount(0)
  await expect(page.getByTestId('team-menu')).toHaveCount(0)
  await expect(page.getByTestId('team-tab-roles')).toHaveCount(0)
  await expect(page.getByTestId('settings-nav-team').first()).toBeVisible()
  await expect(page.getByTestId('settings-nav-roles')).toHaveCount(0)

  // Abrir os perfis direto: "sem acesso" (404), na lista, no novo e no perfil.
  expect((await page.goto('/configuracoes/perfis'))?.status()).toBe(404)
  expect((await page.goto('/configuracoes/perfis/novo'))?.status()).toBe(404)
  const [{ id }] = await db<{ id: string }>(
    `select id from public.roles where organization_id = $1 and name = 'Profissional'`,
    [ADMIN.orgId],
  )
  expect((await page.goto(`/configuracoes/perfis/${id}`))?.status()).toBe(404)
})

test('Administrador(a): perfil da própria ficha travado, tipo editável; edita outra pessoa', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/equipe')
  await expect(page.getByTestId('team-tab-roles')).toBeVisible()
  await expect(page.getByTestId('settings-nav-roles').first()).toBeVisible()

  // A própria ficha.
  await rowOf(page, ADMIN.email).getByTestId('team-edit').click()
  const panel = page.getByTestId('side-panel')
  await expect(panel.getByTestId('team-edit-role')).toBeDisabled()
  await expect(panel.getByTestId('team-edit-own-access')).toHaveText(T.edit.ownAccess)
  await expect(panel.getByTestId('type-health_professional')).toBeEnabled()
  await panel.getByTestId('type-health_professional').check()
  await panel.getByLabel(T.fields.jobTitle, { exact: true }).fill('Dona e médica')
  await panel.getByRole('button', { name: T.edit.save }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const [own] = await db<{ collaborator_type: string; job_title: string; protected: boolean }>(
    `select m.collaborator_type, m.job_title, r.is_protected as protected
       from public.memberships m join public.roles r on r.id = m.role_id
      where m.user_id = $1 and m.organization_id = $2`,
    [ADMIN.userId, ADMIN.orgId],
  )
  expect(own).toEqual({
    collaborator_type: 'health_professional',
    job_title: 'Dona e médica',
    protected: true,
  })

  // Outra pessoa: o perfil é escolhível e a edição grava.
  await rowOf(page, STAFF.email).getByTestId('team-edit').click()
  const other = page.getByTestId('side-panel')
  await expect(other.getByTestId('team-edit-role')).toBeEnabled()
  await expect(other.getByTestId('team-edit-own-access')).toHaveCount(0)
  await other.getByLabel(T.fields.role, { exact: true }).selectOption({ label: 'Recepção' })
  await other.getByLabel(T.fields.jobTitle, { exact: true }).fill('Balcão')
  await other.getByRole('button', { name: T.edit.save }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const [edited] = await db<{ name: string; job_title: string }>(
    `select r.name, m.job_title from public.memberships m join public.roles r on r.id = m.role_id
      where m.user_id = $1 and m.organization_id = $2`,
    [STAFF.userId, ADMIN.orgId],
  )
  expect(edited).toEqual({ name: 'Recepção', job_title: 'Balcão' })

  // O Administrador(a) abre os Perfis de acesso.
  expect((await page.goto('/configuracoes/perfis'))?.status()).toBe(200)
  await expect(page.getByTestId('roles-new')).toBeVisible()
})
