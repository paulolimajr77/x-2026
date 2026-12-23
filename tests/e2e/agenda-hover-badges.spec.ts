// Agenda: quadro "+ Agendar" sob o mouse e selos de situação (tarefa 1.28), contra o Supabase
// LOCAL com o seed (ver login.spec.ts). Clínica própria: o teste cria as pessoas, o serviço e os
// atendimentos por SQL. Datas de março de 2024, no passado, para o "Sem registro" valer sempre.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const m = ptPT.agenda
const ORG = '12800000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '12800000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-agenda-mouse',
  orgName: 'Clínica E2E Mouse',
  email: 'mouse-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '12800000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'mouse-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const JOANA = {
  ...PAULO,
  userId: '12800000-0000-4000-8000-000000000003',
  email: 'mouse-joana.e2e@teste.local',
  fullName: 'Dra. Joana',
}
const SERVICE = '12800000-0000-4000-8000-0000000000e1'
// Segunda a quarta de março de 2024 (Lisboa ainda no horário de inverno: hora escrita = local).
const HOVER_DAY = '2024-03-11'
const OUTSIDE_DAY = '2024-03-12'
const BADGES_DAY = '2024-03-13'
/** A coluna começa às 08:00 e tem 64 px por hora (a mesma medida do desenho). */
const PX_PER_MIN = 64 / 60
const y = (minutes: number) => Math.round((minutes - 8 * 60) * PX_PER_MIN)

async function patient(name: string, n: number) {
  const id = `12800000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
  await db('insert into public.patients (id, organization_id, full_name) values ($1, $2, $3)', [
    id,
    ORG,
    name,
  ])
  return id
}

// `status` já entra no INSERT: o banco local (postgres) é papel confiável e não pede permissão.
async function appointment(
  patientId: string,
  professional: string,
  startsAt: string,
  status: 'scheduled' | 'done' | 'cancelled' | 'no_show' = 'scheduled',
) {
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status)
     values ($1, $2, $3, $4, $5, 60, 'single', 5000, $6)`,
      [ORG, patientId, SERVICE, professional, startsAt, status],
    ),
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
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, 5000)`,
    [SERVICE, ORG],
  )
  // 11:40 cai no passo das 11:30, num dia livre.
  await appointment(await patient('Rita Hover', 1), PAULO.userId, `${HOVER_DAY}T09:00:00Z`)
  // 19:00 estica a grade até 20:00; a outra coluna fica livre para o aviso.
  await appointment(await patient('Carlos Tarde', 2), PAULO.userId, `${OUTSIDE_DAY}T19:00:00Z`)
  // Um atendimento de cada situação, no mesmo dia.
  await appointment(await patient('Ana Feita', 3), PAULO.userId, `${BADGES_DAY}T09:00:00Z`, 'done')
  await appointment(
    await patient('Bia Falta', 4),
    PAULO.userId,
    `${BADGES_DAY}T10:00:00Z`,
    'no_show',
  )
  await appointment(
    await patient('Caio Cancelou', 5),
    PAULO.userId,
    `${BADGES_DAY}T11:00:00Z`,
    'cancelled',
  )
  await appointment(await patient('Dora Pendente', 6), PAULO.userId, `${BADGES_DAY}T12:00:00Z`)
  // Um dia só com desmarcado.
  await appointment(
    await patient('Elza Desistiu', 7),
    PAULO.userId,
    '2024-03-14T09:00:00Z',
    'cancelled',
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

const column = (page: Page, professional: string) =>
  page.locator(`[data-testid="agenda-column"][data-column="${professional}"]`)
const hoverSlot = (page: Page) => page.getByTestId('agenda-hover-slot')
const card = (page: Page, patient: string) =>
  page.getByTestId('appointment-card').filter({ hasText: patient })

test('o quadro segue o mouse, mostra 11:30 às 11:40 e o clique agenda às 11:30', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto(`/agenda?v=day&d=${HOVER_DAY}`)

  const paulo = column(page, PAULO.userId)
  await paulo.hover({ position: { x: 60, y: y(11 * 60 + 40) } })
  await expect(hoverSlot(page)).toHaveText('+ Marcar 11:30')

  // O clique no mesmo ponto abre o formulário com o horário que o quadro prometeu.
  await paulo.click({ position: { x: 60, y: y(11 * 60 + 40) } })
  const panel = page.getByTestId('side-panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByLabel(m.schedule.when.date, { exact: true })).toHaveValue(HOVER_DAY)
  await expect(panel.getByLabel(m.schedule.when.start, { exact: true })).toHaveValue('11:30')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('sobre um cartão o quadro some', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto(`/agenda?v=day&d=${BADGES_DAY}`)

  await card(page, 'Ana Feita').hover()
  await expect(hoverSlot(page)).toHaveCount(0)
  // Saiu do cartão para o fundo da coluna: o quadro volta.
  const paulo = column(page, PAULO.userId)
  await paulo.hover({ position: { x: 60, y: y(14 * 60 + 5) } })
  await expect(hoverSlot(page)).toHaveText('+ Marcar 14:00')
})

test('fora do horário de funcionamento o quadro aparece em cinza com o aviso', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto(`/agenda?v=day&d=${OUTSIDE_DAY}`)

  // A grade vai até 20:00 por causa do atendimento das 19:00; a coluna da Dra. Joana está livre.
  const joana = column(page, JOANA.userId)
  await joana.hover({ position: { x: 60, y: y(19 * 60 + 10) } })
  const slot = hoverSlot(page)
  await expect(slot).toHaveText(`+ Marcar 19:00 · ${m.grid.outsideHours}`)
  await expect(slot).toHaveAttribute('data-warning', 'outside')
})

test('cada situação tem o seu selo, com o nome acessível', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto(`/agenda?v=day&d=${BADGES_DAY}`)

  const badge = (patient: string) => card(page, patient).getByTestId('status-badge')

  await expect(badge('Ana Feita')).toHaveAttribute('data-badge', 'done')
  await expect(badge('Ana Feita')).toHaveAttribute('title', m.status.done)
  await expect(badge('Ana Feita')).toContainText(m.status.done)

  await expect(badge('Bia Falta')).toHaveAttribute('data-badge', 'no_show')
  await expect(badge('Bia Falta')).toHaveAttribute('title', m.status.no_show)
  await expect(badge('Bia Falta')).toContainText(m.status.no_show)

  await expect(badge('Caio Cancelou')).toHaveAttribute('data-badge', 'cancelled')
  await expect(badge('Caio Cancelou')).toHaveAttribute('title', m.status.cancelled)
  await expect(badge('Caio Cancelou')).toContainText(m.status.cancelled)

  // Agendado no passado, sem registro.
  await expect(badge('Dora Pendente')).toHaveAttribute('data-badge', 'unrecorded')
  await expect(badge('Dora Pendente')).toHaveAttribute('title', m.badges.unrecorded)
  await expect(badge('Dora Pendente')).toContainText(m.badges.unrecorded)
  await expect(card(page, 'Dora Pendente')).toHaveAttribute(
    'title',
    new RegExp(`^${m.badges.unrecorded} · `),
  )
})

test('o menu "…" abre a legenda dos cinco selos', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto(`/agenda?v=day&d=${BADGES_DAY}`)

  await page.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem', { name: new RegExp(m.badges.legend) }).click()
  const legend = page.getByTestId('badge-legend')
  await expect(legend).toBeVisible()
  await expect(legend.getByTestId('status-badge')).toHaveCount(5)
  // Pelo data-badge: "Desmarcado" também está dentro de "Desmarcado fora do prazo".
  for (const [badge, name] of [
    ['done', m.status.done],
    ['no_show', m.status.no_show],
    ['cancelled', m.status.cancelled],
    ['late_cancelled', m.status.late_cancelled],
    ['unrecorded', m.badges.unrecorded],
  ]) {
    await expect(legend.locator(`[data-badge="${badge}"]`)).toContainText(name)
  }
})

test('o Mês conta as situações e o dia diz as contagens por extenso', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto(`/agenda?v=month&d=${BADGES_DAY}`)

  const day = page.locator(`[data-testid="month-day"][data-date="${BADGES_DAY}"]`)
  await expect(day.getByTestId('month-counts')).toHaveText('✓ 1 · ✕ 1 · ⊘ 1 · ! 1')
  await expect(day).toHaveAttribute(
    'aria-label',
    /1 realizada, 1 falta, 1 desmarcada, 1 sem registo/,
  )
  await expect(day).toHaveAttribute('title', /1 realizada, 1 falta, 1 desmarcada, 1 sem registo/)
  // Dia só com desmarcado: continua "livre", mas o contador aparece.
  const only = page.locator('[data-testid="month-day"][data-date="2024-03-14"]')
  await expect(only.getByTestId('month-counts')).toHaveText('⊘ 1')
  // Clicar no dia continua abrindo a visão Dia.
  await day.click()
  await expect(page).toHaveURL(new RegExp(`v=day&d=${BADGES_DAY}`))
})

test('no celular o quadro não aparece e o Mês mostra só bolinhas', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/agenda?v=month&d=${BADGES_DAY}`)

  const day = page.locator(`[data-testid="month-day"][data-date="${BADGES_DAY}"]`)
  await expect(day.getByTestId('month-counts')).toBeHidden()
  await expect(day.getByTestId('month-dots')).toBeVisible()

  // Na grade estreita, um toque (pointerType touch) não acende o quadro do mouse.
  // No celular o Dia junta a equipa numa coluna só, com a chave da data (não do profissional).
  await page.goto(`/agenda?v=day&d=${HOVER_DAY}`)
  const dayColumn = column(page, HOVER_DAY)
  await expect(dayColumn).toBeVisible()
  const box = await dayColumn.boundingBox()
  expect(box).not.toBeNull()
  const move = (pointerType: 'mouse' | 'touch') =>
    dayColumn.dispatchEvent('pointermove', {
      pointerType,
      clientX: (box?.x ?? 0) + 30,
      clientY: (box?.y ?? 0) + y(11 * 60 + 40),
      bubbles: true,
    })
  // Controle: o mesmo movimento com o mouse acende o quadro nesta coluna.
  await move('mouse')
  await expect(hoverSlot(page)).toBeVisible()
  await move('touch')
  await expect(hoverSlot(page)).toHaveCount(0)
})
