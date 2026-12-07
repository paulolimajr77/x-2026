// Salas (tarefa 1.2) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

// Os testes mexem nas salas das clínicas do seed: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ORG_BR = '0b000000-0000-4000-8000-000000000001'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

// Clínicas do seed voltam a "recém-criadas": sem salas (como postgres, só no banco local).
test.beforeEach(async () => {
  await db('delete from public.rooms where organization_id in ($1, $2)', [ORG_PT, ORG_BR])
})

test('admin.pt cria "Sala Pilates" com limite 4 e depois a deixa sem limite', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/salas')
  await expect(page.getByTestId('empty-state')).toBeVisible()

  await page.getByTestId('room-new').click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala Pilates')
  await panel.getByTestId('capacity-limited').click()
  // atalho 4 (o campo nasce em 4; o atalho confirma o caminho dos botões)
  await panel.getByRole('button', { name: '2', exact: true }).click()
  await panel.getByRole('button', { name: ptPT.rooms.capacity.increase }).click()
  await panel.getByRole('button', { name: ptPT.rooms.capacity.increase }).click()
  await panel.getByTestId('icon-pilates').click()
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel).toHaveCount(0)

  const card = page.getByTestId('room-card').filter({ hasText: 'Sala Pilates' })
  await expect(card.getByTestId('room-capacity')).toHaveText('4 simultâneos')
  const [row] = await db<{ capacity: number | null; icon: string; organization_id: string }>(
    "select capacity, icon, organization_id from public.rooms where name = 'Sala Pilates'",
  )
  expect(row).toEqual({ capacity: 4, icon: 'pilates', organization_id: ORG_PT })

  await card.getByTestId('room-menu').click()
  await card.getByRole('menuitem', { name: ptPT.rooms.menu.edit }).click()
  await panel.getByTestId('capacity-unlimited').click()
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel).toHaveCount(0)

  await expect(card.getByTestId('room-capacity')).toHaveText(ptPT.rooms.card.unlimited)
  const [after] = await db<{ capacity: number | null }>(
    "select capacity from public.rooms where name = 'Sala Pilates'",
  )
  expect(after.capacity).toBeNull()
})

test('nome repetido mostra o erro e não cria; capacidade fora da faixa não grava', async ({
  page,
}) => {
  await db("insert into public.rooms (organization_id, name) values ($1, 'Sala Pilates')", [ORG_PT])
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/salas')
  await page.getByTestId('room-new').click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.rooms.fields.name).fill('sala pilates')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel.getByText(ptPT.rooms.errors.nameTaken)).toBeVisible()

  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala Nova')
  await panel.getByTestId('capacity-limited').click()
  await panel.getByLabel(ptPT.rooms.capacity.value).fill('100')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel.getByText(ptPT.rooms.errors.invalidCapacity)).toBeVisible()

  const [{ n }] = await db<{ n: string }>(
    'select count(*)::text as n from public.rooms where organization_id = $1',
    [ORG_PT],
  )
  expect(n).toBe('1')
})

test('arquivar tira a sala da lista e libera o nome', async ({ page }) => {
  await db("insert into public.rooms (organization_id, name) values ($1, 'Sala Velha')", [ORG_PT])
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/salas')
  const card = page.getByTestId('room-card').filter({ hasText: 'Sala Velha' })
  await card.getByTestId('room-menu').click()
  await card.getByTestId('room-archive').click()
  await expectConfirm(page, 'Sala Velha')
  await dismiss(page)
  // O foco volta ao botão "…" que abriu o menu, não se perde no corpo da página.
  await expect(card.getByTestId('room-menu')).toBeFocused()
  await expect(card).toBeVisible()
  const [kept] = await db<{ archived_at: string | null }>(
    "select archived_at from public.rooms where name = 'Sala Velha'",
  )
  expect(kept.archived_at).toBeNull()
  await card.getByTestId('room-menu').click()
  await card.getByTestId('room-archive').click()
  await accept(page, ptPT.confirmations.roomArchive.yes)
  await expect(page.getByTestId('room-card')).toHaveCount(0)
  const [row] = await db<{ archived_at: string | null }>(
    "select archived_at from public.rooms where name = 'Sala Velha'",
  )
  expect(row.archived_at).not.toBeNull()
})

test('só vê as salas da própria clínica', async ({ page }) => {
  await db("insert into public.rooms (organization_id, name) values ($1, 'Sala do Brasil')", [
    ORG_BR,
  ])
  await db("insert into public.rooms (organization_id, name) values ($1, 'Sala de Portugal')", [
    ORG_PT,
  ])
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/salas')
  await expect(page.getByText('Sala de Portugal')).toBeVisible()
  await expect(page.getByText('Sala do Brasil')).toHaveCount(0)
})

test('prof.pt não tem a tela de salas (404 na área de configurações)', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  const res = await page.goto('/configuracoes/salas')
  expect(res?.status()).toBe(404)
})

test('sala recusada mantém o nome e a descrição digitados', async ({ page }) => {
  await db("insert into public.rooms (organization_id, name) values ($1, 'Sala Pilates')", [ORG_PT])
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/salas')
  await page.getByTestId('room-new').click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.rooms.fields.name).fill('sala pilates')
  await panel.getByLabel(ptPT.rooms.fields.description).fill('Perto da entrada')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel.getByText(ptPT.rooms.errors.nameTaken)).toBeVisible()
  await expect(panel.getByLabel(ptPT.rooms.fields.name)).toHaveValue('sala pilates')
  await expect(panel.getByLabel(ptPT.rooms.fields.description)).toHaveValue('Perto da entrada')
})
