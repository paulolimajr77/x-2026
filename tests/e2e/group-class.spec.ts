// 1.18: aula em grupo (turma) na agenda, contra o Supabase LOCAL com o seed (ver login.spec.ts).
// Clínica própria: o teste cria a equipe, o serviço de grupo, a sala de 3 vagas e 3 alunos por SQL.
// Os atendimentos ficam em março de 2024 (passado): o selo "Sem registro" vale sempre. Os testes
// seguem em série porque cada um parte do estado deixado pelo anterior.
// Sem desenho próprio: contexto B2Agenda/B2Marcar e os padrões do LEIA-ME.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, dismiss, expectConfirm, confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial', timeout: 90_000 })

const DEV_PASSWORD = 'senha-dev-local-123'
const m = ptPT.agenda
const g = ptPT.agenda.group
const ORG = '11800000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '11800000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-turma',
  orgName: 'Clínica E2E Turma',
  email: 'turma-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '11800000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'turma-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '11800000-0000-4000-8000-0000000000e1'
const ROOM = '11800000-0000-4000-8000-0000000000d1'
const DAY = '2024-03-11'
const STUDENTS = [
  { id: '11800000-0000-4000-8000-0000000000f1', name: 'Rita Turma' },
  { id: '11800000-0000-4000-8000-0000000000f2', name: 'Lara Turma' },
  { id: '11800000-0000-4000-8000-0000000000f3', name: 'Hugo Turma' },
]
const APPT = (n: number) => `11800000-0000-4000-8000-0000000000a${n}`

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents, is_group_class) values ($1, $2, 'Pilates', 60, true, 3000, true)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.rooms (id, organization_id, name, capacity)
     values ($1, $2, 'Sala Pilates', 3)`,
    [ROOM, ORG],
  )
  for (const [i, s] of STUDENTS.entries()) {
    await db(
      `insert into public.patients (id, organization_id, full_name, status)
       values ($1, $2, $3, 'active')`,
      [s.id, ORG, s.name],
    )
    await db(
      `insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
         professional_user_id, starts_at, duration_min, charge_kind, price_cents)
       values ($1, $2, $3, $4, $5, $6, $7, 60, 'single', 3000)`,
      [APPT(i + 1), ORG, s.id, SERVICE, ROOM, PAULO.userId, `${DAY}T09:00:00Z`],
    )
  }
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // Em 440 px o nome da clínica não aparece: basta sair de /login.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

const groupCard = (page: Page) => page.getByTestId('group-card')
const groupPanel = (page: Page) => page.getByTestId('group-panel')
const statusOf = async (n: number) =>
  (
    await db<{ status: string }>('select status from public.appointments where id = $1', [APPT(n)])
  )[0].status

async function openDay(page: Page) {
  await page.goto(`/agenda?v=day&d=${DAY}`)
  await expect(groupCard(page)).toBeVisible({ timeout: 20_000 })
}

async function openGroup(page: Page) {
  // A página recém-carregada pode ainda não ter ligado o clique: repete até o painel abrir.
  await expect(async () => {
    await groupCard(page).getByRole('button').first().click()
    await expect(groupPanel(page)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
}

test('três alunos no mesmo horário viram um cartão só, "Turma · 3/3", sem o quadro "+ Agendar"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openDay(page)

  await expect(groupCard(page)).toHaveCount(1)
  await expect(page.getByTestId('appointment-card')).toHaveCount(0)
  await expect(groupCard(page).getByTestId('group-card-label')).toHaveText('Turma · 3/3')
  for (const s of STUDENTS) await expect(groupCard(page)).toContainText(s.name.split(' ')[0])

  // Todos Agendado e já terminados: um selo só, "Sem registro".
  await expect(groupCard(page).getByTestId('status-badge')).toHaveAttribute(
    'data-badge',
    'unrecorded',
  )

  // O quadro do mouse não aparece sobre o cartão da turma.
  await groupCard(page).hover()
  await expect(page.getByTestId('agenda-hover-slot')).toHaveCount(0)
})

test('o painel da turma lista os alunos e "Adicionar à turma" fica desabilitado com a turma cheia', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openDay(page)
  await openGroup(page)

  const panel = groupPanel(page)
  // O serviço vai no título do painel, que fica acima do corpo (group-panel).
  await expect(
    page.getByText(g.title.replace('{service}', 'Pilates'), { exact: true }),
  ).toBeVisible()
  await expect(panel.getByTestId('group-student')).toHaveCount(3)
  for (const s of STUDENTS) await expect(panel).toContainText(s.name)
  await expect(panel.getByTestId('group-add')).toBeDisabled()
  await expect(panel).toContainText(g.addFull)

  // Cada aluno abre o painel do atendimento dele.
  await panel.getByTestId('group-student').filter({ hasText: 'Lara Turma' }).click()
  await expect(page.getByTestId('appointment-panel')).toBeVisible({ timeout: 20_000 })
  // O nome vai no título do painel (o side-panel que contém o corpo).
  await expect(
    page.getByTestId('side-panel').filter({ has: page.getByTestId('appointment-panel') }),
  ).toContainText('Lara Turma')
})

test('Falta de um aluno pede o motivo, libera a vaga e tira o selo único', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openDay(page)
  await openGroup(page)
  await groupPanel(page).getByTestId('group-student').filter({ hasText: 'Lara Turma' }).click()

  const panel = page.getByTestId('appointment-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  await panel.getByRole('radio', { name: m.status.no_show, exact: true }).click()
  const dialog = await expectConfirm(page, 'Lara Turma')
  await expect(dialog.getByRole('button', { name: m.reason.save, exact: true })).toBeDisabled()
  await dismiss(page)
  expect(await statusOf(2)).toBe('scheduled')

  await panel.getByRole('radio', { name: m.status.no_show, exact: true }).click()
  await confirmModal(page).getByRole('radio', { name: 'Esqueceu', exact: true }).click()
  await accept(page, m.reason.save)
  await expect.poll(() => statusOf(2), { timeout: 20_000 }).toBe('no_show')

  // Falta não ocupa vaga: a turma passa a "2/3", o selo único some (situações diferentes) e
  // sobra uma vaga.
  await openDay(page)
  await expect(groupCard(page).getByTestId('group-card-label')).toHaveText('Turma · 2/3')
  await expect(groupCard(page).getByTestId('status-badge')).toHaveCount(0)
  await openGroup(page)
  const add = groupPanel(page).getByTestId('group-add')
  await expect(add).toBeEnabled()

  // "Adicionar à turma" abre o Agendar com serviço, profissional, sala, dia e hora preenchidos.
  await add.click()
  const schedule = page.getByTestId('side-panel')
  await expect(schedule.getByLabel(m.schedule.service, { exact: true })).toHaveValue(SERVICE)
  await expect(schedule.getByLabel(m.schedule.when.professional, { exact: true })).toHaveValue(
    PAULO.userId,
  )
  await expect(schedule.getByLabel(m.schedule.when.room, { exact: true })).toHaveValue(ROOM)
  await expect(schedule.getByLabel(m.schedule.when.date, { exact: true })).toHaveValue(DAY)
  await expect(schedule.getByLabel(m.schedule.when.start, { exact: true })).toHaveValue('09:00')
})

test('"Marcar todos como Realizado" pede confirmação e grava um por um', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openDay(page)
  await openGroup(page)

  await groupPanel(page).getByTestId('group-mark-all').click()
  await expectConfirm(page, 'Pilates')
  // Cancelar não grava nada.
  await dismiss(page)
  expect(await statusOf(1)).toBe('scheduled')
  expect(await statusOf(3)).toBe('scheduled')

  await groupPanel(page).getByTestId('group-mark-all').click()
  await accept(page, g.markAllConfirm)
  await expect.poll(() => statusOf(1), { timeout: 20_000 }).toBe('done')
  // A tela grava um aluno por vez: o 3 pode chegar depois do 1.
  await expect.poll(() => statusOf(3), { timeout: 20_000 }).toBe('done')
  // Quem faltou continua com a Falta.
  expect(await statusOf(2)).toBe('no_show')
})

test('no celular (440 px) o cartão e o painel da turma não geram rolagem lateral', async ({
  page,
}) => {
  await page.setViewportSize({ width: 440, height: 900 })
  await login(page)
  await openDay(page)
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(await overflow()).toBe(false)

  await openGroup(page)
  await expect(groupPanel(page).getByTestId('group-student')).toHaveCount(3)
  expect(await overflow()).toBe(false)
  // Alvo de toque de no mínimo 44 px (responsividade.md).
  const box = await groupPanel(page).getByTestId('group-mark-all').boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
})
