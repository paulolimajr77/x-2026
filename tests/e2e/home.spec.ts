// Início (tarefa 1.22) contra o Supabase LOCAL. Clínica nova e administrador próprios do teste
// (helper dos E2E): o guia começa em "0 de 10"; criar uma sala e voltar soma o passo "Salas de
// atendimento".
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

const DEV_PASSWORD = 'senha-dev-local-123'

const MEMBER: TempMember = {
  userId: '7a100000-0000-4000-8000-000000000001',
  orgId: '7a200000-0000-4000-8000-000000000001',
  slug: 'teste-home-nova',
  orgName: 'Clínica Nova do Início',
  email: 'admin.home@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
  fullName: 'Paula Lima',
}

const progress = (done: number) =>
  ptPT.home.guide.progress.replace('{done}', String(done)).replace('{total}', '10')

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(MEMBER.email)
  await page.locator('input[type="password"]').fill(MEMBER.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(MEMBER.orgName)
}

test.beforeAll(async () => {
  await createTempMember(MEMBER)
})

test.afterAll(async () => {
  await removeTempMember(MEMBER)
})

test('clínica nova começa em 0 de 10; criar uma sala soma o passo e volta em 1 de 10', async ({
  page,
}) => {
  await login(page)

  // Início sem nenhum passo feito.
  await page.goto('/')
  await expect(page.getByTestId('setup-guide')).toBeVisible()
  await expect(page.getByText(progress(0), { exact: true })).toBeVisible()
  await expect(page.getByTestId('setup-step-rooms')).toHaveAttribute('data-done', 'false')

  // Cria uma sala na tela de Salas.
  await page.goto('/configuracoes/salas')
  await page.getByTestId('room-new').click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala Início')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('room-card').filter({ hasText: 'Sala Início' })).toBeVisible()

  // De volta ao Início: o passo da sala fica feito.
  await page.goto('/')
  await expect(page.getByText(progress(1), { exact: true })).toBeVisible()
  const rooms = page.getByTestId('setup-step-rooms')
  await expect(rooms).toHaveAttribute('data-done', 'true')
  await expect(rooms).toContainText(ptPT.home.guide.steps.rooms)
  await expect(rooms).toContainText(ptPT.home.guide.review)
})
