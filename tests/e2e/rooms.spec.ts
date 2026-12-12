// Salas (tarefa 1.2) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { AGENDA_COLOR_KEYS } from '../../lib/agenda/colors'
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

const ROOM_ICON_KEYS = [
  'default',
  'therapy',
  'pilates',
  'assessment',
  'recovery',
  'equipment',
  'hydro',
  'home_care',
  'massage',
  'consult',
  'kids',
  'mind',
  'bones',
  'eye',
  'dental',
  'lab',
  'video',
  'group',
  'office',
  'beauty',
] as const

test('seletor de ícone: 20 só desenho com nome para leitor de tela; cor do ícone vai ao cartão', async ({
  page,
}) => {
  test.setTimeout(180_000)
  // Sala antiga, criada sem cor: aparece com a cor padrão (petrol).
  await db("insert into public.rooms (organization_id, name) values ($1, 'Sala Antiga')", [ORG_PT])
  await login(page, 'admin.pt@teste.local')
  await page.goto('/configuracoes/salas')
  const oldIcon = page
    .getByTestId('room-card')
    .filter({ hasText: 'Sala Antiga' })
    .getByTestId('room-icon')
  await expect(oldIcon).toHaveCSS('color', 'rgb(10, 110, 120)')

  await page.getByTestId('room-new').click()
  const panel = page.getByTestId('side-panel')
  // O resto do painel não muda.
  await expect(panel.getByLabel(ptPT.rooms.fields.name)).toBeVisible()
  await expect(panel.getByLabel(ptPT.rooms.fields.description)).toBeVisible()
  await expect(panel.getByTestId('capacity-limited')).toBeVisible()

  await expect(panel.locator('[data-testid^="icon-"]')).toHaveCount(20)
  for (const key of ROOM_ICON_KEYS) {
    const icon = panel.getByTestId(`icon-${key}`)
    await expect(icon, key).toHaveText('')
    await expect(icon, key).not.toHaveAttribute('title', /.*/)
    await expect(icon, key).toHaveAttribute('aria-label', ptPT.rooms.icons[key])
    await expect(icon, key).toHaveAttribute('aria-pressed', key === 'default' ? 'true' : 'false')
  }
  await expect(panel.getByText(ptPT.rooms.fields.color)).toBeVisible()
  await expect(
    panel.locator('[data-testid^="color-"]:not([data-testid^="color-used-"])'),
  ).toHaveCount(AGENDA_COLOR_KEYS.length)

  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala Massagem')
  await panel.getByTestId('icon-massage').click()
  await panel.getByTestId('color-wine').click()
  await expect(panel.getByTestId('icon-massage')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByTestId('icon-default')).toHaveAttribute('aria-pressed', 'false')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel).toHaveCount(0)

  const card = page.getByTestId('room-card').filter({ hasText: 'Sala Massagem' })
  await expect(card.getByTestId('room-icon')).toHaveCSS('color', 'rgb(154, 47, 99)')
  const [row] = await db<{ icon: string; color: string }>(
    "select icon, color from public.rooms where name = 'Sala Massagem'",
  )
  expect(row).toEqual({ icon: 'massage', color: 'wine' })

  // Editar mostra o ícone e a cor atuais marcados.
  await card.getByTestId('room-menu').click()
  await card.getByRole('menuitem', { name: ptPT.rooms.menu.edit }).click()
  await expect(panel.getByTestId('icon-massage')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByTestId('color-wine')).toHaveAttribute('data-state', 'on')
})
