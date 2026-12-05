// Agenda: visões, mini-calendário e profissionais (tarefa 1.14), contra o Supabase LOCAL com o
// seed (ver login.spec.ts). Clínica própria: os pacientes das clínicas do seed são apagados por
// outros testes, em paralelo.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const m = ptPT.agenda

const ORG = '19e14000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19e14000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-agenda',
  orgName: 'Clínica E2E Agenda',
  email: 'agenda-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '19e14000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'agenda-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const JOANA = {
  ...PAULO,
  userId: '19e14000-0000-4000-8000-000000000003',
  email: 'agenda-joana.e2e@teste.local',
  fullName: 'Dra. Joana',
}
const SERVICE = '19e14000-0000-4000-8000-0000000000e1'
const ROOM = '19e14000-0000-4000-8000-0000000000f1'
const LONG_NAME = `Maria ${'Albuquerque'.repeat(6)}`

async function patient(name: string, n: number) {
  const id = `19e14000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
  await db('insert into public.patients (id, organization_id, full_name) values ($1, $2, $3)', [
    id,
    ORG,
    name,
  ])
  return id
}

// Março de 2027 em Lisboa ainda é o horário de inverno: a hora escrita é a do relógio.
async function appointment(
  patientId: string,
  professional: string,
  startsAt: string,
  room: string | null = null,
) {
  await db(
    `insert into public.appointments (organization_id, patient_id, service_id, room_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents)
     values ($1, $2, $3, $4, $5, $6, 60, 'single', 5000)`,
    [ORG, patientId, SERVICE, room, professional, startsAt],
  )
}

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PAULO.userId, JOANA.userId]])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  // O plano padrão comporta 2 pessoas.
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await addTempPerson(JOANA)
  await db(
    `update public.memberships set agenda_color = case user_id when $2::uuid then 'terracotta'
       else 'petrol' end where organization_id = $1`,
    [ORG, PAULO.userId],
  )
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, 5000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.rooms (id, organization_id, name, capacity) values ($1, $2, 'Sala Azul', 1)`,
    [ROOM, ORG],
  )
  const rita = await patient('Rita Almeida', 1)
  const carlos = await patient('Carlos Mendes', 2)
  await appointment(rita, PAULO.userId, '2027-03-10T09:00:00Z', ROOM)
  await appointment(carlos, JOANA.userId, '2027-03-10T10:00:00Z')
  // Quatro no mesmo horário (para o "+N").
  for (const [i, professional] of [PAULO, JOANA, PAULO, JOANA].entries()) {
    const id = await patient(`Paciente Grupo ${i}`, 10 + i)
    await appointment(id, professional.userId, '2027-03-16T11:00:00Z')
  }
  await appointment(await patient(LONG_NAME, 20), PAULO.userId, '2027-03-24T09:00:00Z')
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const panel = (page: Page) => page.getByTestId('agenda-panel')
const cards = (page: Page) => page.getByTestId('appointment-card')

test('a administradora vê a semana com os dois atendimentos e o menu como ela deixou', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=week&d=2027-03-10')
  await expect(panel(page)).toHaveAttribute('data-view', 'week')
  await expect(page.getByTestId('agenda-date')).toHaveText('Quarta-feira, 10 de março de 2027')
  await expect(page.getByTestId('agenda-period')).toHaveText('8 – 12 mar')
  // Sábado e domingo fechados e sem atendimento não aparecem.
  await expect(page.getByTestId('agenda-column')).toHaveCount(5)
  await expect(cards(page)).toHaveCount(2)
  const rita = cards(page).filter({ hasText: 'Rita Almeida' })
  await expect(rita).toContainText('09:00')
  await expect(rita).toContainText('Fisioterapia')
  await expect(rita).toContainText(`Dr. Paulo · ${m.charge.single}`)
  // O valor não vai para a grade.
  await expect(page.getByTestId('agenda-panel')).not.toContainText('50,00')

  const menu = page.getByTestId('sidebar-desktop')
  const width = async () =>
    Math.round((await menu.getByTestId('nav-agenda').boundingBox())?.width ?? Number.NaN)
  // A agenda não recolhe o menu sozinha.
  await expect.poll(width).toBeGreaterThan(150)

  // Filtro de profissionais.
  const filter = page.getByTestId('professional-filter')
  await filter.getByRole('checkbox', { name: 'Dra. Joana' }).click()
  await expect(cards(page)).toHaveCount(1)
  await filter.getByRole('checkbox', { name: 'Dra. Joana' }).click()
  await expect(cards(page)).toHaveCount(2)

  // Período seguinte.
  await page.getByRole('link', { name: m.next, exact: true }).click()
  await expect(page.getByTestId('agenda-period')).toHaveText('15 – 19 mar')

  // Recolher e expandir na agenda valem como nas outras telas e ficam lembrados.
  await menu.getByRole('button', { name: 'Recolher menu' }).click()
  await expect.poll(width).toBeLessThan(60)
  await page.goto('/pacientes')
  await expect.poll(width).toBeLessThan(60)
  await page.goto('/agenda?v=week&d=2027-03-10')
  await menu.getByRole('button', { name: 'Expandir menu' }).click()
  await expect.poll(width).toBeGreaterThan(150)
  await page.reload()
  await expect.poll(width).toBeGreaterThan(150)
})

test('o profissional com "só os meus" vê só o próprio atendimento', async ({ page }) => {
  await login(page, PAULO.email)
  await page.goto('/agenda?v=week&d=2027-03-10')
  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page)).toContainText('Rita Almeida')
  await expect(page.getByText('Carlos Mendes')).toHaveCount(0)
  const filter = page.getByTestId('professional-filter')
  await expect(filter.getByRole('checkbox')).toHaveCount(1)
  await expect(filter).not.toContainText('Dra. Joana')
})

test('em abril de 2027 o dia 25 aparece em vermelho no mini-calendário', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=week&d=2027-03-10')
  const mini = page.getByTestId('mini-calendar')
  await expect(mini.locator('[data-date="2027-03-10"]')).toHaveAttribute('data-marked', 'true')
  await expect(mini.locator('[data-date="2027-03-13"]')).toHaveAttribute('data-closed', 'true')
  // A seta troca só o mês do calendário.
  await mini.getByRole('link', { name: m.mini.nextMonth }).click()
  await expect(page.getByTestId('mini-month')).toHaveText('Abril 2027')
  await expect(page.getByTestId('agenda-period')).toHaveText('8 – 12 mar')
  const day = mini.locator('[data-date="2027-04-25"]')
  await expect(day).toHaveAttribute('data-holiday', 'true')
  await expect(day).toHaveCSS('color', 'rgb(155, 35, 24)')
  await expect(day).toHaveAccessibleName(new RegExp(ptPT.holidays.freedom_day))
  // Tocar no dia leva a grade até ele; o mês mostra o feriado.
  await day.click()
  await expect(page).toHaveURL(/d=2027-04-25/)
  await page.getByRole('radio', { name: m.views.month, exact: true }).click()
  await expect(panel(page)).toHaveAttribute('data-view', 'month')
  await expect(page.getByTestId('month-day')).toHaveCount(42)
  await expect(page.locator('[data-testid="month-day"][data-date="2027-04-25"]')).toContainText(
    m.holiday,
  )
})

test('na semana, quatro no mesmo horário viram dois e um "+2" que abre o Dia', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=week&d=2027-03-16')
  await expect(cards(page)).toHaveCount(2)
  const more = page.getByTestId('agenda-overflow')
  await expect(more).toHaveText('+2')
  await more.click()
  await expect(page).toHaveURL(/v=day&d=2027-03-16/)
  await expect(cards(page)).toHaveCount(4)
  // No Dia, uma coluna por profissional.
  await expect(page.getByTestId('agenda-column')).toHaveCount(2)
})

test('Salas: o dia por sala, com o aviso de quem está sem sala, e a volta', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=week&d=2027-03-10')
  await page.getByRole('radio', { name: m.byRooms, exact: true }).click()
  await expect(page).toHaveURL(/v=rooms&d=2027-03-10/)
  await expect(panel(page)).toHaveAttribute('data-view', 'rooms')
  await expect(page.getByTestId('agenda-column-header')).toContainText('Sala Azul')
  await expect(cards(page)).toHaveCount(1)
  await expect(page.getByTestId('rooms-without-room')).toHaveText(
    '1 atendimento do dia sem sala não aparece aqui.',
  )
  await page.getByRole('radio', { name: m.byProfessionals, exact: true }).click()
  await expect(page).toHaveURL(/v=week&d=2027-03-10/)
  await expect(cards(page)).toHaveCount(2)
})

test('no telemóvel a agenda abre no Dia, sem rolagem horizontal e com alvos de 44 px', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/agenda?d=2027-03-16')
  await expect(panel(page)).toHaveAttribute('data-view', 'week')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(panel(page)).toHaveAttribute('data-view', 'day')
  await expect(page.getByTestId('agenda-column')).toHaveCount(1)
  await expect(page.getByTestId('agenda-column-header')).toContainText(m.wholeTeam)
  await expect(cards(page)).toHaveCount(4)
  await expect(page.getByTestId('mini-calendar')).toBeHidden()
  await expect(page.getByTestId('professional-filter')).toBeHidden()

  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth)
  for (const view of ['day', 'three_days', 'week', 'month', 'rooms']) {
    await page.goto(`/agenda?v=${view}&d=2027-03-16`)
    await expect(panel(page)).toHaveAttribute('data-view', view)
    // Em 3 dias o servidor ainda não sabe que é um celular: espera o corte em um cartão.
    if (view === 'three_days') await expect(cards(page)).toHaveCount(1)
    expect(await pageWidth(), view).toBeLessThanOrEqual(390)
    const short = await page.locator('main').evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('a, button')]
        .filter((el) => el.offsetParent !== null)
        .filter((el) => {
          const box = el.getBoundingClientRect()
          return box.height < 43.5 || box.width < 43.5
        })
        .map((el) => el.getAttribute('aria-label') ?? el.textContent),
    )
    expect(short, view).toEqual([])
  }

  // Em 3 dias a coluna é estreita: um cartão e o "+N", ambos legíveis e tocáveis.
  await page.goto('/agenda?v=three_days&d=2027-03-16')
  await expect(page.getByTestId('agenda-overflow')).toHaveText('+3')
  await expect(cards(page)).toHaveCount(1)
  // Na semana (três lado a lado no máximo), a hora do cartão estreito não é cortada.
  await page.goto('/agenda?v=week&d=2027-03-16')
  await expect(cards(page)).toHaveCount(2)
  const clipped = await cards(page).evaluateAll(
    (list) =>
      list
        .map((el) => el.querySelector<HTMLElement>('.whitespace-nowrap')!)
        .filter((el) => el.scrollWidth > el.clientWidth).length,
  )
  expect(clipped).toBe(0)

  // Nome muito longo corta com reticências dentro do cartão.
  await page.goto('/agenda?v=day&d=2027-03-24')
  await expect(page.getByTestId('agenda-column')).toHaveCount(1)
  const line = cards(page).filter({ hasText: LONG_NAME }).locator('.truncate').first()
  await expect(line).toContainText(LONG_NAME)
  const cut = await line.evaluate(
    (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
  )
  expect(cut).toBe(true)
  expect(await pageWidth()).toBeLessThanOrEqual(390)
})

test('"Usar esta visão como padrão" grava e vale ao reabrir', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/agenda?v=three_days&d=2027-03-10')
  await expect(panel(page)).toHaveAttribute('data-view', 'three_days')
  await page.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem', { name: new RegExp(m.defaultView.label) }).click()
  await expect(page.getByTestId('agenda-default-saved')).toHaveText(m.defaultView.saved)
  expect(
    await db(
      `select agenda_default_view as view from public.memberships
        where organization_id = $1 and user_id = $2`,
      [ORG, ADMIN.userId],
    ),
  ).toEqual([{ view: 'three_days' }])
  await page.goto('/agenda?d=2027-03-10')
  await expect(panel(page)).toHaveAttribute('data-view', 'three_days')
})
