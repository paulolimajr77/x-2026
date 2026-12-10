// 1.35: marcar só com pagamento confirmado (sinal ou cheio), contra o Supabase LOCAL. Clínica
// própria; cada caso tem o seu paciente e o seu dia (março de 2027) e liga a regra por SQL, menos o
// primeiro, que prova o cartão de Configurações › Horários. Sem desenho do novo: contexto B2Marcar,
// B2MarcarCel e B2Acoes. Textos novos ainda sem chave no i18n: a prova é por data-testid e por banco.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial', timeout: 90_000 })

const DEV_PASSWORD = 'senha-dev-local-123'
const a = ptPT.agenda
const s = ptPT.agenda.schedule
const ORG = '13500000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '13500000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-sinal',
  orgName: 'Clínica E2E Sinal',
  email: 'sinal-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '13500000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'sinal-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
// Marca e recebe, vê valores, mas não tem "Marcar sem pagamento".
const RECEPTION = {
  userId: '13500000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'sinal-recepcao.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Recepção que recebe',
  fullName: 'Rita Recepção',
}
const SERVICE = '13500000-0000-4000-8000-0000000000e1'
const patient = (n: number) => `13500000-0000-4000-8000-0000000000f${n}`

// Um paciente e um dia por caso; serviço avulso de 60,00 €.
const SAVED = { n: 1, name: 'Sara Sinal', day: '2027-03-22' }
const DEPOSIT = { n: 2, name: 'Davi Deposito', day: '2027-03-23' }
const RECEIVE = { n: 3, name: 'Rosa Recebe', day: '2027-03-24' }
const EXCEPTION = { n: 4, name: 'Elisa Excecao', day: '2027-03-25' }
const FULL = { n: 5, name: 'Fabio Cheio', day: '2027-03-30' }
const MOBILE = { n: 6, name: 'Marta Celular', day: '2027-03-29' }
const DENIED = { n: 7, name: 'Nuno Negado', day: '2027-03-31' }
type Case = { n: number; name: string; day: string }

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PAULO.userId, RECEPTION.userId]])
}

/** Liga a regra da clínica direto no banco (o primeiro caso grava pelo cartão). */
const setRule = (mode: 'off' | 'deposit' | 'full', percent: number | null = null) =>
  db(
    `insert into public.org_settings (organization_id, booking_payment_mode,
       booking_deposit_percent, booking_hold_minutes)
     values ($1, $2, $3::smallint, 120)
     on conflict (organization_id) do update
       set booking_payment_mode = excluded.booking_payment_mode,
           booking_deposit_percent = excluded.booking_deposit_percent,
           booking_hold_minutes = 120`,
    [ORG, mode, percent],
  )

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select r.id, $1, k,
            case when k in ('agenda.view', 'agenda.create', 'agenda.edit', 'patients.view')
                 then 'team' end
       from r, unnest(array['agenda.view', 'agenda.create', 'agenda.edit', 'patients.view',
                            'patients.finance_view', 'finance.view', 'finance.edit']) k`,
    [ORG, RECEPTION.role],
  )
  await addTempPerson(RECEPTION)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, false, 6000)`,
    [SERVICE, ORG],
  )
  for (const p of [SAVED, DEPOSIT, RECEIVE, EXCEPTION, FULL, MOBILE, DENIED]) {
    await db(
      `insert into public.patients (id, organization_id, full_name, status)
       values ($1, $2, $3, 'active')`,
      [patient(p.n), ORG, p.name],
    )
  }
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // Em 440 px o nome da clínica não aparece: basta sair de /login.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

const panel = (page: Page) => page.getByTestId('side-panel')
const card = (page: Page, name: string) =>
  page.getByTestId('appointment-card').filter({ hasText: name })

/** Abre o Agendar do dia e preenche paciente, serviço, hora (10:00) e "Avulso". */
async function fillSchedule(page: Page, who: Case) {
  await page.goto(`/agenda?v=day&d=${who.day}`)
  await page.getByRole('button', { name: s.button, exact: true }).click()
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill(who.name.split(' ')[0])
  await p.getByRole('button', { name: new RegExp(who.name) }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByLabel(s.when.professional, { exact: true }).selectOption({ label: 'Dr. Paulo' })
  await p.getByLabel(s.when.date, { exact: true }).fill(who.day)
  await p.getByLabel(s.when.start, { exact: true }).fill('10:00')
  await p.getByRole('radio', { name: s.charge.single }).click()
  return p
}

/** Marca como a recepção, com o Sinal ligado: a marcação nasce "Aguardando pagamento". */
async function preBook(page: Page, who: Case) {
  await setRule('deposit', 30)
  await login(page, RECEPTION.email)
  const p = await fillSchedule(page, who)
  await expect(p.getByTestId('pending-payment-banner')).toBeVisible()
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden()
}

async function openCard(page: Page, who: Case) {
  await page.goto(`/agenda?v=day&d=${who.day}`)
  const side = page.getByTestId('side-panel')
  // O cartão vem pronto do servidor: repete o clique até a página responder.
  await expect(async () => {
    if ((await side.count()) === 0) {
      await card(page, who.name).getByRole('button').click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const open = page.getByTestId('appointment-panel')
  await expect(open).toBeVisible({ timeout: 20_000 })
  return open
}

const rowsOf = (who: Case) =>
  db<{
    status: string
    hold_ok: boolean
    note: string | null
    by: string | null
  }>(
    `select status,
            coalesce(payment_hold_until > now() + interval '100 minutes'
                     and payment_hold_until <= now() + interval '121 minutes', false) as hold_ok,
            booked_without_payment_note as note, booked_without_payment_by as by
       from public.appointments where organization_id = $1 and patient_id = $2`,
    [ORG, patient(who.n)],
  )

const entriesOf = (who: Case) =>
  db<{ part: string; amount_cents: string; status: string; paid_method: string | null }>(
    `select fe.appointment_part as part, fe.amount_cents, fe.status, fe.paid_method
       from public.finance_entries fe
       join public.appointments ap on ap.id = fe.appointment_id
      where ap.organization_id = $1 and ap.patient_id = $2
      order by fe.appointment_part`,
    [ORG, patient(who.n)],
  )

test('o administrador liga "Sinal 30%" em Definições › Horários e guarda', async ({ page }) => {
  await setRule('off')
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/horarios')
  const box = page.getByTestId('booking-payment-card')
  await expect(box).toBeVisible()
  const stored = async () =>
    (
      await db<{ mode: string; pct: number | null }>(
        `select booking_payment_mode as mode, booking_deposit_percent as pct
           from public.org_settings where organization_id = $1`,
        [ORG],
      )
    )[0]
  // De fábrica desligada: a pergunta do que o paciente perde só existe com Sinal.
  expect((await stored())?.mode).toBe('off')
  await expect(box.getByTestId('booking-forfeit')).toHaveCount(0)

  // Antes da hidratação o clique não grava: repete até o banco ter o valor.
  await expect(async () => {
    await box.getByTestId('booking-mode').locator('[value="deposit"]').click()
    await box.getByTestId('booking-deposit-percent').fill('30')
    await box.getByTestId('booking-payment-save').click()
    expect(await stored()).toEqual({ mode: 'deposit', pct: 30 })
  }).toPass({ timeout: 30_000 })

  await page.reload()
  await expect(box.getByTestId('booking-deposit-percent')).toHaveValue('30')
  await expect(box.getByTestId('booking-forfeit')).toBeVisible()
})

test('recepção marca avulsa de 60,00 €: Aguardando pagamento, aviso com prazo e selo no cartão', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setRule('deposit', 30)
  await login(page, RECEPTION.email)
  const p = await fillSchedule(page, DEPOSIT)
  const banner = p.getByTestId('pending-payment-banner')
  await expect(banner).toContainText('18,00')
  await expect(banner).toContainText('60,00')
  await expect(banner).toContainText(/\d{1,2}:\d{2}/)
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden()

  expect(await rowsOf(DEPOSIT)).toEqual([
    { status: 'pending_payment', hold_ok: true, note: null, by: null },
  ])
  expect(await entriesOf(DEPOSIT)).toEqual([
    { part: 'balance', amount_cents: '4200', status: 'pending', paid_method: null },
    { part: 'deposit', amount_cents: '1800', status: 'pending', paid_method: null },
  ])
  await page.goto(`/agenda?v=day&d=${DEPOSIT.day}`)
  await expect(card(page, DEPOSIT.name).getByTestId('pending-badge')).toBeVisible()
})

test('"Receber sinal 18,00 €" passa a Agendado e mostra quem confirmou', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await preBook(page, RECEIVE)
  const open = await openCard(page, RECEIVE)
  await expect(open.getByTestId('pending-payment-banner')).toBeVisible()
  // A recepção não tem "Marcar sem pagamento": o painel não oferece "Confirmar sem pagamento".
  await expect(open.getByTestId('confirm-without-payment')).toHaveCount(0)
  const receive = open.getByTestId('receive-deposit')
  await expect(receive).toContainText('18,00')
  await open.getByTestId('pay-now-method').selectOption('mbway')
  await receive.click()

  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.scheduled, {
    timeout: 20_000,
  })
  await expect(page.getByTestId('booking-confirmed-by')).toContainText(RECEPTION.fullName)
  await expect(page.getByTestId('pending-payment-banner')).toHaveCount(0)
  expect(await rowsOf(RECEIVE)).toMatchObject([{ status: 'scheduled' }])
  expect(await entriesOf(RECEIVE)).toEqual([
    { part: 'balance', amount_cents: '4200', status: 'pending', paid_method: null },
    { part: 'deposit', amount_cents: '1800', status: 'paid', paid_method: 'mbway' },
  ])
})

test('sem a permissão não há "Marcar sem pagamento"; com ela marca com justificativa', async ({
  page,
}) => {
  const NOTE = 'Paciente idosa, paga na recepção'
  await page.setViewportSize({ width: 1440, height: 900 })
  await setRule('deposit', 30)

  await login(page, RECEPTION.email)
  const denied = await fillSchedule(page, DENIED)
  await expect(denied.getByTestId('pending-payment-banner')).toBeVisible()
  await expect(denied.getByTestId('book-without-payment')).toHaveCount(0)
  await expect(denied.getByTestId('without-payment-note')).toHaveCount(0)
  await page.context().clearCookies()

  await login(page, ADMIN.email)
  const p = await fillSchedule(page, EXCEPTION)
  await p.getByTestId('book-without-payment').click()
  await p.getByTestId('without-payment-note').fill(NOTE)
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden()

  expect(await rowsOf(EXCEPTION)).toEqual([
    { status: 'scheduled', hold_ok: false, note: NOTE, by: ADMIN.userId },
  ])
  const open = await openCard(page, EXCEPTION)
  await expect(open.getByTestId('booked-without-payment')).toContainText('Ana Gestora')
  await expect(open.getByTestId('booked-without-payment')).toContainText(NOTE)
})

test('pagamento cheio com "Receber agora": nasce Agendado com um lançamento recebido', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setRule('full')
  await login(page, RECEPTION.email)
  const p = await fillSchedule(page, FULL)
  await expect(p.getByTestId('pending-payment-banner')).toContainText('60,00')
  await p.getByTestId('pay-now-method').selectOption('mbway')
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden()

  expect(await rowsOf(FULL)).toMatchObject([{ status: 'scheduled' }])
  expect(await entriesOf(FULL)).toEqual([
    { part: 'full', amount_cents: '6000', status: 'paid', paid_method: 'mbway' },
  ])
})

test('celular (440 px): aviso e botões visíveis, sem rolagem lateral', async ({ page }) => {
  const noSideScroll = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0)
  const inside = async (testId: string) => {
    const el = page.getByTestId(testId).last()
    await el.scrollIntoViewIfNeeded()
    await expect(el).toBeVisible()
    const box = (await el.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(440)
  }
  await page.setViewportSize({ width: 440, height: 900 })
  await setRule('deposit', 30)
  await login(page, RECEPTION.email)
  const p = await fillSchedule(page, MOBILE)
  await expect(p.getByTestId('pending-payment-banner')).toBeVisible()
  await inside('pending-payment-banner')
  await inside('pay-now-method')
  await noSideScroll()
  const submit = p.getByRole('button', { name: s.submit, exact: true })
  await submit.scrollIntoViewIfNeeded()
  await expect(submit).toBeVisible()
  await submit.click()
  await expect(panel(page)).toBeHidden()

  // O painel do atendimento pré-marcado: aviso e "Receber sinal" também cabem.
  await openCard(page, MOBILE)
  await inside('pending-payment-banner')
  await inside('receive-deposit')
  await noSideScroll()
})
