// Bloqueios com repetição, teclado e arrastar na grade (tarefa 1.17), contra o Supabase LOCAL com o seed
// (ver login.spec.ts). Clínica própria; março de 2027 (Lisboa ainda em UTC).
import { expect, test, type Locator, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const a = ptPT.agenda
const b = ptPT.agenda.blocks
const s = ptPT.agenda.schedule
const ORG = '19e17000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e17000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-bloqueios',
  orgName: 'Clínica E2E Bloqueios',
  email: 'bloqueios-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e17000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'bloqueios-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19e17000-0000-4000-8000-0000000000e1'
const MARIA = '19e17000-0000-4000-8000-0000000000f1'
const appt = (n: number) => `19e17000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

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
       single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, 15000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Bloqueio Teste', '+351912171001')`,
    [MARIA, ORG],
  )
  // Quartas 3 e 17 de março, 09:00.
  for (const day of [3, 17]) {
    await db(
      `insert into public.appointments (id, organization_id, patient_id, service_id,
         professional_user_id, starts_at, duration_min, charge_kind, price_cents)
       values ($1, $2, $3, $4, $5, $6, 60, 'single', 15000)`,
      [
        appt(day),
        ORG,
        MARIA,
        SERVICE,
        PAULO.userId,
        `2027-03-${String(day).padStart(2, '0')}T09:00:00Z`,
      ],
    )
  }
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const side = (page: Page) => page.getByTestId('side-panel')
const card = (page: Page) =>
  page.getByTestId('appointment-card').filter({ hasText: 'Maria Bloqueio' })
const status = (page: Page) => page.getByTestId('agenda-keyboard-status')
const blocks = () =>
  db<{ n: number }>(
    'select count(*)::int as n from public.agenda_blocks where organization_id = $1',
    [ORG],
  ).then((rows) => rows[0].n)
const startOf = (id: string) =>
  db<{ at: Date }>(
    'select starts_at as at from public.appointments where id = $1 and organization_id = $2',
    [id, ORG],
  ).then((rows) => rows[0].at.toISOString())

/** Foca a grade e desce até o horário (a página já tem de responder ao teclado). */
async function cursorAt(page: Page, time: string) {
  const grid = page.getByTestId('agenda-grid')
  await expect(async () => {
    await grid.blur()
    await grid.focus()
    await expect(status(page)).not.toBeEmpty({ timeout: 1000 })
  }).toPass()
  for (let i = 0; i < 48; i++) {
    if ((await status(page).textContent())?.startsWith(time)) return
    await page.keyboard.press('ArrowDown')
  }
  throw new Error(`horário ${time} não encontrado na grade`)
}

/** Pega o cartão com o teclado e desce `steps` meias horas antes de soltar. */
async function moveCard(page: Page, steps: number) {
  await expect(async () => {
    await card(page).getByRole('button').focus()
    await page.keyboard.press(' ')
    await expect(page.getByTestId('agenda-cursor')).toBeVisible({ timeout: 1000 })
  }).toPass()
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press(' ')
}

test('bloqueia as terças por cinco semanas', async ({ page }) => {
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-02')
  await expect(async () => {
    await page.getByRole('button', { name: ptPT.shell.moreActions }).click({ timeout: 2000 })
    await page.getByRole('menuitem', { name: new RegExp(b.menu) }).click({ timeout: 2000 })
    await expect(side(page)).toBeVisible({ timeout: 2000 })
  }).toPass()
  const panel = side(page)
  await panel.getByRole('button', { name: b.tabs.repeat, exact: true }).click()
  await panel.getByRole('button', { name: a.weekdaysShort.tue, exact: true }).click()
  await panel.getByLabel(b.from, { exact: true }).fill('12:00')
  await panel.getByLabel(b.to, { exact: true }).fill('13:00')
  await panel.getByLabel(b.fromDate, { exact: true }).fill('2027-03-02')
  await panel.getByLabel(b.untilDate, { exact: true }).fill('2027-03-30')
  await expect(panel.getByTestId('block-count')).toContainText('5')
  await panel.getByRole('button', { name: b.reasons.lunch, exact: true }).click()
  await panel.getByRole('button', { name: b.submit, exact: true }).click()
  await expect(page.getByTestId('agenda-notice')).toHaveText(b.created)
  expect(await blocks()).toBe(5)
  await expect(page.getByTestId('agenda-block')).toHaveCount(1)
  await page.goto('/agenda?v=day&d=2027-03-30')
  await expect(page.getByTestId('agenda-block')).toHaveCount(1)
})

test('Enter num horário livre abre o Agendar; dentro do bloco aparece o aviso', async ({
  page,
}) => {
  await login(page)
  // Tela baixa: o horário em foco pelo teclado tem de rolar junto.
  await page.setViewportSize({ width: 1280, height: 420 })
  await page.goto('/agenda?v=day&d=2027-03-09')
  await cursorAt(page, '12:00')
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('agenda-cursor')).toBeInViewport()
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowUp')
  await cursorAt(page, '12:00')
  await page.keyboard.press('Enter')
  const panel = side(page)
  await expect(panel.getByLabel(s.when.start, { exact: true })).toHaveValue('12:00')
  await panel.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await panel.getByRole('button', { name: /Maria Bloqueio Teste/ }).click()
  await panel.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await panel.getByLabel(s.when.professional, { exact: true }).selectOption({ label: 'Dr. Paulo' })
  await panel.getByRole('radio', { name: s.charge.courtesy }).click()
  await panel.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel.getByTestId('schedule-issues')).toContainText(s.issues.blocked)
})

test('remarcar pelo teclado de 09:00 para 11:00 continua lá depois de recarregar', async ({
  page,
}) => {
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-03')
  await moveCard(page, 4)
  await expect(page.getByTestId('agenda-notice')).toHaveText(a.move.moved)
  await page.reload()
  await expect(card(page)).toContainText('11:00')
  expect(await startOf(appt(3))).toBe('2027-03-03T11:00:00.000Z')
})

test('mover para dentro de um bloqueio pede confirmação', async ({ page }) => {
  await db(
    `insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at)
     values ($1, $2, '2027-03-17T12:00:00Z', '2027-03-17T13:00:00Z')`,
    [ORG, PAULO.userId],
  )
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-17')
  await moveCard(page, 6)
  await expect(page.getByTestId('agenda-move-issues')).toContainText(s.issues.blocked)
  expect(await startOf(appt(17))).toBe('2027-03-17T09:00:00.000Z')
  await page.getByRole('button', { name: a.move.confirm, exact: true }).click()
  await expect(page.getByTestId('agenda-notice')).toHaveText(a.move.moved)
  expect(await startOf(appt(17))).toBe('2027-03-17T12:00:00.000Z')
})

test('editar "só este" e depois a série inteira diz quantos mudaram', async ({ page }) => {
  await login(page)
  const openBlock = async () => {
    await page.goto('/agenda?v=day&d=2027-03-23')
    await expect(async () => {
      await page.getByTestId('agenda-block').getByRole('button').click({ timeout: 2000 })
      await expect(side(page)).toBeVisible({ timeout: 2000 })
    }).toPass()
    return side(page)
  }
  let panel = await openBlock()
  await panel.getByLabel(b.endTime, { exact: true }).fill('13:30')
  await panel.getByRole('button', { name: b.save, exact: true }).click()
  await expect(page.getByTestId('agenda-notice')).toHaveText(b.changed)

  // A versão da série é a da última gravação: depois do "só este", a série ainda salva.
  panel = await openBlock()
  await panel.getByLabel(b.scope.label, { exact: true }).selectOption('series')
  await panel.getByLabel(b.endTime, { exact: true }).fill('13:00')
  await panel.getByRole('button', { name: b.save, exact: true }).click()
  await expect(page.getByTestId('agenda-notice')).toHaveText(b.changedMany.replace('{count}', '5'))
})

test('excluir a série tira os cinco bloqueios', async ({ page }) => {
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-23')
  await expect(async () => {
    await page.getByTestId('agenda-block').getByRole('button').click({ timeout: 2000 })
    await expect(side(page)).toBeVisible({ timeout: 2000 })
  }).toPass()
  const panel = side(page)
  // Pedir para excluir "só este" e trocar para a série não pode apagar tudo num clique.
  await panel.getByRole('button', { name: b.remove, exact: true }).click()
  await expectConfirm(page, ptPT.confirmations.blockDelete.text)
  await dismiss(page)
  expect(await blocks()).toBeGreaterThan(1)
  await panel.getByLabel(b.scope.label, { exact: true }).selectOption('series')
  await panel.getByRole('button', { name: b.remove, exact: true }).click()
  await expectConfirm(page, ptPT.confirmations.blockDelete.textSeries)
  await accept(page, ptPT.confirmations.blockDelete.yes)
  await expect(page.getByTestId('agenda-notice')).toHaveText(b.removedMany.replace('{count}', '5'))
  // Fica só o bloqueio avulso do dia 17.
  expect(await blocks()).toBe(1)
})

const ROOM_A = '19e17000-0000-4000-8000-0000000000a1'
const ROOM_B = '19e17000-0000-4000-8000-0000000000b1'

async function book(n: number, day: string, hour: string, roomId: string | null) {
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, room_id, starts_at, duration_min, charge_kind, price_cents)
     values ($1, $2, $3, $4, $5, $6, $7, 60, 'single', 15000)`,
    [appt(n), ORG, MARIA, SERVICE, PAULO.userId, roomId, `${day}T${hour}:00Z`],
  )
}

/** A página já responde ao teclado, então já responde ao mouse. */
async function gridReady(page: Page) {
  await page.setViewportSize({ width: 1280, height: 1400 })
  await cursorAt(page, '09:00')
}

/** Arrasta o cartão `dx`, `dy` pixels com o mouse. */
async function dragCard(page: Page, target: Locator, dx: number, dy: number) {
  const box = (await target.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 12
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await page.mouse.move(x + dx, y + dy, { steps: 12 })
  await page.mouse.up()
}

test('arrastar de 09:00 para 11:00 continua lá depois de recarregar', async ({ page }) => {
  await book(10, '2027-03-10', '09:00', null)
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-10')
  await gridReady(page)
  // 64 px por hora.
  await dragCard(page, card(page), 0, 128)
  await expect(page.getByTestId('agenda-notice')).toHaveText(a.move.moved)
  // Arrastar não é clicar: o painel do atendimento não abre.
  await expect(side(page)).toHaveCount(0)
  await page.reload()
  await expect(card(page)).toContainText('11:00')
  expect(await startOf(appt(10))).toBe('2027-03-10T11:00:00.000Z')
})

test('na visão Salas arrastar troca de sala; sala cheia devolve o cartão', async ({ page }) => {
  await db(
    `insert into public.rooms (id, organization_id, name, capacity)
     values ($1, $3, 'Sala A', 1), ($2, $3, 'Sala B', 1)`,
    [ROOM_A, ROOM_B, ORG],
  )
  await book(11, '2027-03-11', '09:00', ROOM_A)
  await book(12, '2027-03-11', '11:00', ROOM_A)
  await login(page)
  await page.goto('/agenda?v=rooms&d=2027-03-11')
  await gridReady(page)
  const column = (id: string) => page.locator(`[data-column="${id}"]`)
  const first = (roomId: string) => column(roomId).getByTestId('appointment-card').first()
  const width = (await column(ROOM_A).boundingBox())!.width

  await dragCard(page, first(ROOM_A), width, 0)
  await expect(page.getByTestId('agenda-notice')).toHaveText(a.move.moved)
  await expect(column(ROOM_B).getByTestId('appointment-card')).toHaveCount(1)
  const roomOf = (id: string) =>
    db<{ room_id: string }>(
      'select room_id from public.appointments where id = $1 and organization_id = $2',
      [id, ORG],
    ).then((rows) => rows[0].room_id)
  expect(await roomOf(appt(11))).toBe(ROOM_B)

  // O das 11:00 vai para a Sala B às 09:00, onde já não cabe. O profissional também está ocupado:
  // primeiro vem o aviso, e ao confirmar o banco recusa a sala.
  await dragCard(page, column(ROOM_A).getByTestId('appointment-card'), width, -128)
  await expect(page.getByTestId('agenda-move-issues')).toContainText(s.issues.professional_busy)
  await page.getByRole('button', { name: a.move.confirm, exact: true }).click()
  await expect(page.getByTestId('agenda-move-error')).toHaveText(s.errors.roomFull)
  await expect(column(ROOM_A).getByTestId('appointment-card')).toHaveCount(1)
  expect(await roomOf(appt(12))).toBe(ROOM_A)
  expect(await startOf(appt(12))).toBe('2027-03-11T11:00:00.000Z')
})

test('agendar pelo mouse não deixa o quadro do teclado; o aviso antigo some', async ({ page }) => {
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-18')
  await gridReady(page)
  await book(20, '2027-03-18', '09:00', null)
  await page.reload()
  await gridReady(page)
  // Deixa um aviso na tela antes de abrir o Agendar.
  await dragCard(page, card(page), 0, 128)
  await expect(page.getByTestId('agenda-notice')).toHaveText(a.move.moved)
  await page.getByTestId('agenda-grid').blur()
  const column = page.getByTestId('agenda-column').first()
  await column.click({ position: { x: 40, y: 400 } })
  await expect(side(page)).toBeVisible()
  await expect(page.getByTestId('agenda-notice')).toHaveCount(0)
  await side(page).getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(side(page)).toHaveCount(0)
  await expect(page.getByTestId('agenda-cursor')).toHaveCount(0)
  await expect(page.getByTestId('agenda-grid')).not.toBeFocused()
})

test('atendimento em cima de um bloqueio não o esconde', async ({ page }) => {
  await db(
    `insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at)
     values ($1, $2, '2027-03-19T12:00:00Z', '2027-03-19T13:00:00Z')`,
    [ORG, PAULO.userId],
  )
  await book(21, '2027-03-19', '12:00', null)
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-19')
  await gridReady(page)
  const blockBox = (await page.getByTestId('agenda-block').boundingBox())!
  const cardBox = (await card(page).boundingBox())!
  expect(blockBox.x + blockBox.width - (cardBox.x + cardBox.width)).toBeGreaterThanOrEqual(20)
  // A faixa que sobra abre o bloqueio.
  await page.mouse.click(blockBox.x + blockBox.width - 10, blockBox.y + blockBox.height / 2)
  await expect(side(page).getByTestId('block-panel')).toBeVisible()
})
