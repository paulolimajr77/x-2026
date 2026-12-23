// Quem precisa de retorno (tarefa 1.13) contra o Supabase LOCAL (ver login.spec.ts). Clínica e
// pessoas próprias, apagadas no fim: pacientes em cada faixa, com e sem marcação futura, um
// arquivado, um inativo, um que nunca veio e uma visita de outro profissional.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const m = ptPT.patients.return
const s = ptPT.agenda.schedule
const ORG = '19f13000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19f13000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-fila-retorno',
  orgName: 'Clínica E2E Fila de Retorno',
  email: 'retorno-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
}
const RITA = {
  userId: '19f13000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'retorno-rita.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dra. Rita',
  collaboratorType: 'health_professional' as const,
}
const TIAGO = {
  userId: '19f13000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'retorno-tiago.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Tiago',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19f13000-0000-4000-8000-0000000000e1'
const ANA = '19f13000-0000-4000-8000-0000000000f1'
const BRUNO = '19f13000-0000-4000-8000-0000000000f2'
const CELIA = '19f13000-0000-4000-8000-0000000000f3'
const DUARTE = '19f13000-0000-4000-8000-0000000000f4'
const ELISA = '19f13000-0000-4000-8000-0000000000f5'
const FABIO = '19f13000-0000-4000-8000-0000000000f6'
const GABI = '19f13000-0000-4000-8000-0000000000f7'
const HELENA = '19f13000-0000-4000-8000-0000000000f8'

const countLabel = (count: number) => (count === 1 ? '1 paciente' : `${count} pacientes`)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

test.beforeAll(async () => {
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(RITA)
  await addTempPerson(TIAGO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents)
     values ($1, $2, 'Fisioterapia', 30, true, 5000)`,
    [SERVICE, ORG],
  )
  // Ana (75 dias), Bruno (120 dias, visita do Dr. Tiago), Célia (95 dias com marcação futura),
  // Duarte (10 dias), Elisa (40 dias), Fábio (nunca veio), Gabi (arquivada, 70 dias) e Helena
  // (inativa, 80 dias).
  await db(
    `insert into public.patients
       (id, organization_id, full_name, phone_e164, status, archived_at)
     values
       ($1, $9, 'Ana Retorno', '+351912130001', 'active', null),
       ($2, $9, 'Bruno Sumido', '+351912130002', 'active', null),
       ($3, $9, 'Célia Marca', '+351912130003', 'active', null),
       ($4, $9, 'Duarte Recente', '+351912130004', 'active', null),
       ($5, $9, 'Elisa Meio', '+351912130005', 'active', null),
       ($6, $9, 'Fábio Nunca', '+351912130006', 'active', null),
       ($7, $9, 'Gabi Arquiva', '+351912130007', 'active', now()),
       ($8, $9, 'Helena Inativa', '+351912130008', 'inactive', null)`,
    [ANA, BRUNO, CELIA, DUARTE, ELISA, FABIO, GABI, HELENA, ORG],
  )
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status)
     values
       ($1, $2, $4, $6, now() - interval '75 days', 30, 'courtesy', 'done'),
       ($1, $3, $4, $7, now() - interval '120 days', 30, 'courtesy', 'done'),
       ($1, $5, $4, $6, now() - interval '95 days', 30, 'courtesy', 'done'),
       ($1, $5, $4, $6, now() + interval '7 days', 30, 'courtesy', 'scheduled'),
       ($1, $8, $4, $6, now() - interval '10 days', 30, 'courtesy', 'done'),
       ($1, $9, $4, $6, now() - interval '40 days', 30, 'courtesy', 'done'),
       ($1, $10, $4, $6, now() - interval '70 days', 30, 'courtesy', 'done'),
       ($1, $11, $4, $6, now() - interval '80 days', 30, 'courtesy', 'done')`,
      [ORG, ANA, BRUNO, SERVICE, CELIA, RITA.userId, TIAGO.userId, DUARTE, ELISA, GABI, HELENA],
    ),
  )
})

test.afterAll(async () => {
  await db('delete from auth.users where id = $1', [RITA.userId])
  await db('delete from auth.users where id = $1', [TIAGO.userId])
  await removeTempMember(ADMIN)
})

const rows = (page: Page) => page.getByTestId('return-row')
const row = (page: Page, name: string) => rows(page).filter({ hasText: name })
const chips = (page: Page) => page.getByRole('group', { name: m.chips.label })
const chip = (page: Page, key: 'queue' | '90_plus' | '60_90' | '30_60' | '0_30' | 'inactive') =>
  chips(page).getByRole('link').filter({ hasText: m.chips[key] })

/** Abre o painel pela seta da linha. */
async function openPanel(page: Page, name: string) {
  await row(page, name)
    .getByRole('button', { name: m.openDetails.replace('{name}', name) })
    .click()
  await expect(page.getByTestId('return-panel')).toBeVisible()
}

/** Hoje no fuso da clínica, em AAAA-MM-DD. */
const lisbonToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(new Date())
const plusDays = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
const shortDate = (day: string) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'short', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

test('a fila mostra quem passou 60 dias e deixa de fora quem nunca veio e quem saiu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes/retorno')

  await expect(page.getByRole('heading', { name: m.title, exact: true })).toBeVisible()
  // Chip padrão: 60 dias ou mais, com a marcação futura separada.
  await expect(rows(page)).toHaveCount(3)
  const noNext = page.getByTestId('return-group-noNext')
  await expect(noNext).toContainText('Ana Retorno')
  await expect(noNext).toContainText('Bruno Sumido')
  await expect(noNext).toContainText(m.groups.noNextHint)
  await expect(page.getByTestId('return-group-scheduled')).toContainText('Célia Marca')
  await expect(page.getByTestId('return-group-scheduled')).toContainText(m.groups.scheduledHint)
  // Quem já tem atendimento marcado mostra o selo; o profissional da última visita aparece.
  await expect(row(page, 'Célia Marca')).toContainText(m.scheduledTag)
  await expect(row(page, 'Ana Retorno')).toContainText('Dra. Rita')
  await expect(row(page, 'Bruno Sumido')).toContainText('Dr. Tiago')
  for (const name of ['Fábio Nunca', 'Gabi Arquiva']) {
    await expect(page.getByText(name)).toHaveCount(0)
  }
  // As contagens são da fila inteira, não do recorte do chip.
  await expect(chip(page, 'queue')).toContainText(countLabel(3))
  await expect(chip(page, '90_plus')).toContainText(countLabel(2))
  await expect(chip(page, '60_90')).toContainText(countLabel(1))
  await expect(chip(page, '30_60')).toContainText(countLabel(1))
  await expect(chip(page, '0_30')).toContainText(countLabel(1))
  await expect(chip(page, 'inactive')).toContainText(countLabel(1))
})

test('cada chip recorta a sua faixa e marca o ativo', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes/retorno')

  await chip(page, 'inactive').click()
  await expect(page).toHaveURL(/chip=inactive/)
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Helena Inativa')).toBeVisible()
  await expect(chip(page, 'inactive')).toHaveAttribute('aria-current', 'page')

  await chip(page, '30_60').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Elisa Meio')).toBeVisible()

  await chip(page, '0_30').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Duarte Recente')).toBeVisible()

  await chip(page, '60_90').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Ana Retorno')).toBeVisible()
})

test('a busca acha sem acento, ignora a contagem e limpa', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes/retorno')

  const search = page.getByRole('searchbox', { name: m.search.label })
  await search.fill('celia')
  await page.getByRole('button', { name: m.search.submit }).click()
  await expect(page).toHaveURL(/q=celia/)
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Célia Marca')).toBeVisible()
  // A busca não muda as contagens dos chips.
  await expect(chip(page, 'queue')).toContainText(countLabel(3))

  await page.getByRole('link', { name: m.search.clear }).click()
  await expect(rows(page)).toHaveCount(3)

  await search.fill('zzz')
  await page.getByRole('button', { name: m.search.submit }).click()
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.search)

  // Telefone, com ou sem máscara.
  await search.fill('912 130 002')
  await page.getByRole('button', { name: m.search.submit }).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Bruno Sumido')).toBeVisible()
})

test('o quadro mostra as colunas, com profissional e telefone, e os inativos recolhidos', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes/retorno?view=board')

  await expect(page.getByRole('link', { name: m.views.board, exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // No quadro as colunas são as faixas: não há os cartões de faixa.
  await expect(chips(page)).toHaveCount(0)
  const board = (key: string) => page.getByTestId(`return-board-${key}`)
  await expect(board('90_plus')).toContainText('Bruno Sumido')
  await expect(board('90_plus')).toContainText('Célia Marca')
  await expect(board('90_plus')).toContainText('Dr. Tiago')
  await expect(board('90_plus')).toContainText(/912\s?130\s?002/)
  await expect(board('60_90')).toContainText('Ana Retorno')
  await expect(board('30_60')).toContainText('Elisa Meio')
  await expect(board('0_30')).toContainText('Duarte Recente')
  await expect(board('0_30')).toContainText(/10 dias/)
  // Inativos começa recolhido e abre pelo botão.
  await expect(board('inactive')).toHaveCount(0)
  await page.getByTestId('return-board-inactive-toggle').click()
  await expect(board('inactive')).toContainText('Helena Inativa')

  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/pacientes/retorno')
  await expect(rows(page)).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('o filtro por profissional deixa só a última visita dele', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes/retorno')

  await page.getByLabel(m.professional.label, { exact: true }).selectOption({ label: 'Dra. Rita' })
  await page.getByRole('button', { name: m.search.submit }).click()
  await expect(page).toHaveURL(new RegExp(`professional=${RITA.userId}`))
  await expect(rows(page)).toHaveCount(2)
  await expect(row(page, 'Ana Retorno')).toBeVisible()
  await expect(row(page, 'Célia Marca')).toBeVisible()
  await expect(page.getByText('Bruno Sumido')).toHaveCount(0)

  await page.getByLabel(m.professional.label, { exact: true }).selectOption({ label: 'Dr. Tiago' })
  await page.getByRole('button', { name: m.search.submit }).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, 'Bruno Sumido')).toBeVisible()

  // Limpar filtros também volta o campo do profissional para "Todos".
  await page.getByRole('link', { name: m.clearFilters }).click()
  await expect(page).toHaveURL(/\/pacientes\/retorno$/)
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByLabel(m.professional.label, { exact: true })).toHaveValue('')
})

test('o painel tem os atalhos de contato e regista o contato feito', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes/retorno')
  await openPanel(page, 'Ana Retorno')

  const panel = page.getByTestId('return-panel')
  await expect(panel.getByTestId('return-whatsapp')).toHaveAttribute(
    'href',
    'https://wa.me/351912130001',
  )
  await expect(panel.getByTestId('return-call')).toHaveAttribute('href', 'tel:+351912130001')
  await expect(panel.getByTestId('return-record')).toHaveAttribute('href', `/pacientes/${ANA}`)

  await panel.getByLabel(m.panel.channel, { exact: true }).selectOption('whatsapp')
  await panel.getByLabel(m.panel.outcome, { exact: true }).fill('Ligou, pediu para marcar')
  await panel.getByTestId('return-register').click()
  // A primeira chamada compila a ação no servidor de desenvolvimento: dá folga.
  await expect(panel.getByRole('status')).toContainText(m.panel.registered, { timeout: 20_000 })

  const logs = await db<{ channel: string; outcome: string; created_by: string }>(
    `select channel, outcome, created_by from public.patient_contact_logs
      where organization_id = $1 and patient_id = $2`,
    [ORG, ANA],
  )
  expect(logs).toEqual([
    { channel: 'whatsapp', outcome: 'Ligou, pediu para marcar', created_by: ADMIN.userId },
  ])
})

test('marca e limpa o próximo contato', async ({ page }) => {
  const day = plusDays(lisbonToday(), 5)
  await login(page)
  await page.goto('/pacientes/retorno')
  await openPanel(page, 'Ana Retorno')

  const panel = page.getByTestId('return-panel')
  await panel.getByLabel(m.panel.nextTitle, { exact: true }).fill(day)
  await panel.getByTestId('return-mark-next').click()
  await expect(panel.getByRole('status')).toContainText(m.panel.nextSaved)
  const marked = await db<{ next_contact_on: string }>(
    `select to_char(next_contact_on, 'YYYY-MM-DD') as next_contact_on
       from public.patients where organization_id = $1 and id = $2`,
    [ORG, ANA],
  )
  expect(marked).toEqual([{ next_contact_on: day }])

  // A fila já traz a data: reabrir mostra o próximo contato e o caminho para limpar.
  await page.reload()
  await openPanel(page, 'Ana Retorno')
  await expect(page.getByTestId('return-panel')).toContainText(
    m.nextContact.replace('{date}', shortDate(day)),
  )
  await page.getByRole('button', { name: m.panel.clearNext }).click()
  await expect
    .poll(async () => {
      const cleared = await db<{ next_contact_on: string | null }>(
        `select next_contact_on from public.patients where organization_id = $1 and id = $2`,
        [ORG, ANA],
      )
      return cleared[0]?.next_contact_on
    })
    .toBeNull()
  // O campo de data acompanha: não sobra a data antiga para regravar sem querer.
  await expect(
    page.getByTestId('return-panel').getByLabel(m.panel.nextTitle, { exact: true }),
  ).toHaveValue('')
})

test('agendar pelo painel cria a marcação do paciente', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes/retorno')
  await openPanel(page, 'Ana Retorno')
  await page.getByRole('button', { name: m.panel.schedule, exact: true }).click()

  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await panel.getByLabel(s.when.professional, { exact: true }).selectOption({ label: 'Dra. Rita' })
  await panel.getByLabel(s.when.date, { exact: true }).fill('2027-05-10')
  await panel.getByLabel(s.when.start, { exact: true }).fill('10:00')
  await panel.getByRole('radio', { name: s.charge.courtesy }).click()
  await panel.getByRole('button', { name: s.submit, exact: true }).click()

  await expect(page.getByTestId('appointment-created')).toContainText(s.created)
  const created = await db<{ hhmm: string }>(
    `select to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm
       from public.appointments
      where organization_id = $1 and patient_id = $2 and status = 'scheduled'
        and (starts_at at time zone 'Europe/Lisbon')::date = '2027-05-10'`,
    [ORG, ANA],
  )
  expect(created).toEqual([{ hhmm: '10:00' }])
})

test('o cartão da lista leva à fila, com trilha e voltar, e o endereço antigo redireciona', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes')

  // O cartão conta a fila de 60+ inteira (inclui a Célia, que já marcou).
  const card = page.getByTestId('patient-indicator-needReturn')
  await expect(card).toContainText('3')
  await card.click()
  await expect(page).toHaveURL(/\/pacientes\/retorno$/)
  await expect(page.getByText(m.breadcrumb, { exact: true })).toBeVisible()
  await expect(chip(page, 'queue')).toContainText(countLabel(3))

  await page.getByTestId('return-back').click()
  await expect(page).toHaveURL(/\/pacientes$/)
  // O filtro do cartão deixou de existir na lista: não há chip "Precisam de retorno" nela.
  await page.goto('/pacientes?filtro=need_return')
  await expect(page).toHaveURL(/\/pacientes\/retorno$/)
})

test('o selo da janela e Limpar filtros', async ({ page }) => {
  await login(page)
  await page.goto('/pacientes/retorno')
  await expect(page.getByTestId('return-window-tag')).toHaveCount(0)

  await chip(page, '0_30').click()
  const tag = page.getByTestId('return-window-tag')
  await expect(tag).toContainText(m.chips['0_30'])
  await expect(page.getByTestId('return-summary')).toContainText(countLabel(1))
  await page.getByRole('link', { name: m.clearFilters }).click()
  await expect(page).toHaveURL(/\/pacientes\/retorno$/)
  await expect(rows(page)).toHaveCount(3)
  await expect(tag).toHaveCount(0)
})

test('no computador o painel fica ao lado, com a primeira linha escolhida; no celular abre por cima', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes/retorno')

  const panel = page.getByTestId('return-panel')
  await expect(panel).toBeVisible()
  const firstName = (await rows(page).first().getByTestId('return-row-name').innerText()).trim()
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(firstName)
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(panel.getByTestId('return-data')).toContainText(/\d{3}\s?\d{3}\s?\d{3}/)

  // Escolher outra linha troca o painel, sem janela por cima.
  await openPanel(page, 'Ana Retorno')
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ana Retorno')
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/pacientes/retorno')
  await expect(page.getByTestId('return-panel')).toHaveCount(0)
  await openPanel(page, 'Ana Retorno')
  await expect(page.getByTestId('side-panel')).toBeVisible()
})

test('o menu da linha tem as ações do paciente e leva ao campo certo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes/retorno')

  const menuOf = (name: string) =>
    row(page, name).getByRole('button', { name: m.rowMenu.replace('{name}', name) })
  await menuOf('Bruno Sumido').click()
  await expect(page.getByRole('menuitem', { name: m.panel.whatsapp })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: m.panel.call })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: m.menu.record })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: m.menu.schedule })).toBeVisible()
  await page.getByRole('menuitem', { name: m.menu.register }).click()
  const panel = page.getByTestId('return-panel')
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Bruno Sumido')
  await expect(panel.getByLabel(m.panel.outcome, { exact: true })).toBeFocused()

  await menuOf('Ana Retorno').click()
  await page.getByRole('menuitem', { name: m.menu.markNext }).click()
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ana Retorno')
  await expect(panel.getByLabel(m.panel.nextTitle, { exact: true })).toBeFocused()
})

test('depois de registrar o contato o campo limpa e o botão só volta a valer com texto novo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/pacientes/retorno')
  await openPanel(page, 'Bruno Sumido')

  const panel = page.getByTestId('return-panel')
  const outcome = panel.getByLabel(m.panel.outcome, { exact: true })
  await outcome.fill('Primeira tentativa')
  await panel.getByTestId('return-register').click()
  // A primeira chamada compila a ação no servidor de desenvolvimento: dá folga.
  await expect(panel.getByRole('status')).toContainText(m.panel.registered, { timeout: 20_000 })
  await expect(outcome).toHaveValue('')
  await expect(panel.getByTestId('return-register')).toBeDisabled()

  // Um segundo registro idêntico não é gravado por engano.
  const count = async () =>
    (
      await db<{ n: string }>(
        `select count(*)::text as n from public.patient_contact_logs
          where organization_id = $1 and patient_id = $2`,
        [ORG, BRUNO],
      )
    )[0].n
  expect(await count()).toBe('1')

  await outcome.fill('Segunda tentativa')
  await expect(panel.getByTestId('return-register')).toBeEnabled()
})
