// 1.34: prazo para desmarcar ou remarcar sem perder a sessão, contra o Supabase LOCAL. Clínica
// própria, um paciente por caso. Os atendimentos ficam em março de 2024 (passado): estão sempre
// fora do prazo, em qualquer dia em que o teste rode. Sem desenho próprio: contexto B2Acoes.
import { expect, test, type Locator, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { confirmModal, dismiss } from './helpers/confirm'
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial', timeout: 90_000 })

const DEV_PASSWORD = 'senha-dev-local-123'
const a = ptPT.agenda
const late = ptPT.agenda.late
const cd = ptPT.hours.cancelDeadline
const ORG = '13400000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '13400000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-prazo',
  orgName: 'Clínica E2E Prazo',
  email: 'prazo-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '13400000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'prazo-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
// Desmarca e remarca, mas não tem "Perdoar desmarcação fora do prazo".
const RECEPTION = {
  userId: '13400000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'prazo-recepcao.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Recepção sem perdão',
  fullName: 'Rita Recepção',
}
const SERVICE = '13400000-0000-4000-8000-0000000000e1'
const SALE = '13400000-0000-4000-8000-0000000000c1'
const patient = (n: number) => `13400000-0000-4000-8000-0000000000f${n}`
const appt = (n: number) => `13400000-0000-4000-8000-0000000000a${n}`

const PACK = { n: 1, name: 'Paula Pacote', day: '2024-03-11' }
const CLINIC = { n: 2, name: 'Carla Clinica', day: '2024-03-12' }
const WAIVED = { n: 3, name: 'Vera Perdao', day: '2024-03-13' }
const DRAGGED = { n: 4, name: 'Duarte Arrasta', day: '2024-03-14' }
const MOBILE = { n: 5, name: 'Marta Celular', day: '2024-03-15' }
const RECORD = { n: 6, name: 'Filipa Ficha', day: '2024-03-18' }

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PAULO.userId, RECEPTION.userId]])
}

/** Atendimento às 09:00, marcado há dois dias (fora dos 15 minutos de carência). */
async function book(id: string, who: { n: number; day: string }, packageSale: string | null) {
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, sale_id, created_at)
     values ($1, $2, $3, $4, $5, $6, 60, $7, $8, $9, now() - interval '2 days')`,
    [
      id,
      ORG,
      patient(who.n),
      SERVICE,
      PAULO.userId,
      `${who.day}T09:00:00Z`,
      packageSale ? 'package' : 'single',
      packageSale ? null : 6000,
      packageSale,
    ],
  )
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
     select r.id, $1, k, 'team', case when k = 'agenda.change_status' then 'free' end
       from r, unnest(array['agenda.view', 'agenda.edit', 'agenda.change_status',
                            'patients.view']) k`,
    [ORG, RECEPTION.role],
  )
  await addTempPerson(RECEPTION)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, true, 6000)`,
    [SERVICE, ORG],
  )
  for (const p of [PACK, CLINIC, WAIVED, DRAGGED, MOBILE, RECORD]) {
    await db(
      `insert into public.patients (id, organization_id, full_name, status)
       values ($1, $2, $3, 'active')`,
      [patient(p.n), ORG, p.name],
    )
  }
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 4, 20000, 0, 20000, 5000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, patient(PACK.n), SERVICE, await addPack(ORG, SERVICE, 4, 20000)],
  )
  await book(appt(1), PACK, SALE)
  for (const p of [CLINIC, WAIVED, DRAGGED, MOBILE]) await book(appt(p.n), p, null)
  // Ficha: um desmarcado comum e um fora do prazo, gravados direto no banco.
  await db(
    `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status, cancel_requested_by,
       late_cancel)
     values ($1, $2, $3, $4, '2024-03-18T09:00:00Z', 60, 'courtesy', 'cancelled', 'clinic', false),
            ($1, $2, $3, $4, '2024-03-19T09:00:00Z', 60, 'courtesy', 'cancelled', 'patient', true)`,
    [ORG, patient(RECORD.n), SERVICE, PAULO.userId],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email = ADMIN.email) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // Em 390 px o nome da clínica não aparece: basta sair de /login.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

const card = (page: Page, name: string) =>
  page.getByTestId('appointment-card').filter({ hasText: name })

async function openAppointment(page: Page, who: { name: string; day: string }) {
  await page.goto(`/agenda?v=day&d=${who.day}`)
  const side = page.getByTestId('side-panel')
  // O cartão vem pronto do servidor: repete o clique até a página responder.
  await expect(async () => {
    if ((await side.count()) === 0) {
      await card(page, who.name).getByRole('button').click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const panel = page.getByTestId('appointment-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  return panel
}

/** Escolhe "Desmarcado" no painel e responde "Quem pediu?". */
async function askToCancel(page: Page, panel: Locator, who: 'patient' | 'clinic') {
  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  const dialog = page.getByTestId('appointment-status-confirm')
  await expect(dialog).toBeVisible()
  await requester(dialog, who).click()
  return dialog
}

const requester = (dialog: Locator, who: 'patient' | 'clinic') =>
  dialog.getByTestId('cancel-requester').getByRole('radio', { name: late[who], exact: true })

const reason = (dialog: Locator) => dialog.getByRole('radio', { name: 'Outro', exact: true })

const rowsOf = (n: number) =>
  db<{
    id: string
    status: string
    late_cancel: boolean
    requested: string | null
    waived_by: string | null
    note: string | null
    hhmm: string
  }>(
    `select id, status, late_cancel, cancel_requested_by as requested,
            late_cancel_waived_by as waived_by, late_cancel_waiver_note as note,
            to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm
       from public.appointments where organization_id = $1 and patient_id = $2
      order by starts_at`,
    [ORG, patient(n)],
  )

const warning = (hours: number) =>
  late.warning.replace('{hours}', String(hours)).replace('{deadline}', '24')

test('o administrador muda o prazo, a tela mostra o valor novo e volta para 24', async ({
  page,
}) => {
  const stored = async () =>
    (
      await db<{ h: number }>(
        'select cancel_deadline_hours as h from public.org_settings where organization_id = $1',
        [ORG],
      )
    )[0]?.h ?? 24
  await login(page)
  await page.goto('/configuracoes/horarios')
  const box = page.getByTestId('cancel-deadline')
  const input = box.getByLabel(cd.label, { exact: true })
  await expect(input).toHaveValue('24')

  for (const hours of [48, 24]) {
    // Antes da hidratação o clique não grava: repete até o banco ter o valor.
    await expect(async () => {
      await input.fill(String(hours))
      await box.getByRole('button', { name: cd.save, exact: true }).click()
      await expect(box.getByRole('status')).toContainText(cd.saved, { timeout: 5_000 })
      expect(await stored()).toBe(hours)
    }).toPass({ timeout: 30_000 })
    await page.reload()
    await expect(input).toHaveValue(String(hours))
  }
})

test('paciente desmarca fora do prazo: aviso com a sessão, selo no cartão e no painel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const panel = await openAppointment(page, PACK)
  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  const dialog = page.getByTestId('appointment-status-confirm')
  await reason(dialog).click()
  const yes = dialog.getByTestId('appointment-status-confirm-yes')
  // Com o motivo escolhido, ainda falta dizer quem pediu.
  await expect(yes).toBeDisabled()
  await requester(dialog, 'patient').click()

  const alert = dialog.getByTestId('late-cancel-warning')
  await expect(alert).toContainText(warning(0))
  await expect(alert).toContainText(
    late.sessionLost.replace('{number}', '1').replace('{total}', '4'),
  )
  await expect(yes).toHaveText(late.cancelLate)
  await yes.click()

  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.late_cancelled, {
    timeout: 20_000,
  })
  await expect(page.getByTestId('appointment-status-author')).toContainText(
    `${a.status.late_cancelled} por Ana Gestora em`,
  )
  await expect(page.getByTestId('appointment-status-reason')).toContainText(
    `${a.status.late_cancelled} · Outro`,
  )
  expect(await rowsOf(PACK.n)).toMatchObject([
    { status: 'cancelled', late_cancel: true, requested: 'patient', waived_by: null },
  ])

  await page.goto(`/agenda?v=day&d=${PACK.day}`)
  await expect(card(page, PACK.name)).toHaveAttribute('data-status', 'cancelled')
  await expect(card(page, PACK.name).getByTestId('status-badge')).toHaveAttribute(
    'data-badge',
    'late_cancelled',
  )
})

test('quando a clínica desmarca, o paciente não perde', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const panel = await openAppointment(page, CLINIC)
  const dialog = await askToCancel(page, panel, 'clinic')
  await expect(dialog.getByTestId('late-cancel-warning')).toHaveCount(0)
  await expect(dialog.getByTestId('cancel-consequence')).toContainText('60,00')
  await expect(dialog.getByRole('checkbox', { name: late.waive })).toHaveCount(0)
  await reason(dialog).click()
  const yes = dialog.getByTestId('appointment-status-confirm-yes')
  await expect(yes).toHaveText(a.reason.save)
  await yes.click()

  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.cancelled, {
    timeout: 20_000,
  })
  expect(await rowsOf(CLINIC.n)).toMatchObject([
    { status: 'cancelled', late_cancel: false, requested: 'clinic' },
  ])
  // A cobrança avulsa pendente saiu.
  expect(
    await db('select 1 from public.finance_entries where appointment_id = $1', [appt(CLINIC.n)]),
  ).toEqual([])
  await page.goto(`/agenda?v=day&d=${CLINIC.day}`)
  await expect(card(page, CLINIC.name).getByTestId('status-badge')).toHaveAttribute(
    'data-badge',
    'cancelled',
  )
})

test('quem não tem a permissão não vê "Perdoar a perda"', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, RECEPTION.email)
  const panel = await openAppointment(page, WAIVED)
  const dialog = await askToCancel(page, panel, 'patient')
  await expect(dialog.getByTestId('late-cancel-warning')).toContainText(warning(0))
  await expect(dialog.getByRole('checkbox', { name: late.waive })).toHaveCount(0)
  await dismiss(page)
  expect(await rowsOf(WAIVED.n)).toMatchObject([{ status: 'scheduled' }])
})

test('o administrador perdoa a perda, e só com justificativa', async ({ page }) => {
  const NOTE = 'Atestado médico apresentado'
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const panel = await openAppointment(page, WAIVED)
  const dialog = await askToCancel(page, panel, 'patient')
  await reason(dialog).click()
  await dialog.getByRole('checkbox', { name: late.waive }).click()
  const yes = dialog.getByTestId('appointment-status-confirm-yes')
  await expect(yes).toHaveText(late.cancelNoLoss)
  await expect(yes).toBeDisabled()
  const note = dialog.getByLabel(late.waiverNote, { exact: true })
  await note.fill('abc')
  await expect(yes).toBeDisabled()
  await note.fill(NOTE)
  await yes.click()

  await expect(page.getByTestId('late-cancel-waiver')).toHaveText(
    a.panel.waivedBy.replace('{name}', 'Ana Gestora').replace('{note}', NOTE),
    { timeout: 20_000 },
  )
  await expect(page.getByTestId('appointment-status')).toHaveText(a.status.cancelled)
  expect(await rowsOf(WAIVED.n)).toMatchObject([
    { status: 'cancelled', late_cancel: false, waived_by: ADMIN.userId, note: NOTE },
  ])
})

test('arrastar fora do prazo pergunta quem pediu; "Paciente" cria a nova marcação', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1400 })
  await login(page)
  await page.goto(`/agenda?v=day&d=${DRAGGED.day}`)
  const dialog = page.getByTestId('reschedule-dialog')
  // Antes da hidratação o arrasto não faz nada: repete até a janela abrir.
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      const box = (await card(page, DRAGGED.name).boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + 12
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 8, y + 8, { steps: 4 })
      // 64 px por hora: duas horas para baixo.
      await page.mouse.move(x, y + 128, { steps: 12 })
      await page.mouse.up()
    }
    await expect(dialog).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  await expect(dialog.getByTestId('late-cancel-warning')).toContainText(
    a.reschedule.window.replace('{hours}', '0').replace('{deadline}', '24'),
  )
  const confirm = dialog.getByTestId('reschedule-confirm')
  await expect(confirm).toBeDisabled()
  await requester(dialog, 'patient').click()
  // A frase da cobrança traz a hora das duas marcações (09:00 → 11:00, no fuso de Lisboa).
  await expect(dialog).toContainText('às 09:00')
  await expect(dialog).toContainText('às 11:00')
  await expect(confirm).toHaveText(late.rescheduleLate)
  // A original vira desmarcada: pede o motivo.
  await expect(confirm).toBeDisabled()
  await reason(dialog).click()
  // Até aqui nada foi gravado.
  expect(await rowsOf(DRAGGED.n)).toMatchObject([{ status: 'scheduled', hhmm: '09:00' }])
  await confirm.click()

  await expect(card(page, DRAGGED.name)).toHaveCount(2, { timeout: 20_000 })
  expect(await rowsOf(DRAGGED.n)).toMatchObject([
    { id: appt(DRAGGED.n), status: 'cancelled', late_cancel: true, hhmm: '09:00' },
    { status: 'scheduled', late_cancel: false, hhmm: '11:00' },
  ])
})

test('a ficha mostra "Desmarcado" e "Desmarcado fora do prazo"', async ({ page }) => {
  await login(page)
  await page.goto(`/pacientes/${patient(RECORD.n)}?aba=appointments`)
  const rows = page.getByTestId('record-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.getByText(ptPT.patients.record.status_cancelled, { exact: true })).toHaveCount(
    1,
  )
  await expect(
    rows.getByText(ptPT.patients.record.status_late_cancelled, { exact: true }),
  ).toHaveCount(1)
})

test('celular (390 px): as duas janelas cabem; "Clínica" só move a marcação', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await login(page)
  const fits = async (dialog: Locator, button: Locator) => {
    await expect(dialog).toBeVisible()
    // poll: a janela entra com animação.
    await expect
      .poll(async () => {
        const box = (await dialog.boundingBox())!
        return box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 780
      })
      .toBe(true)
    await button.scrollIntoViewIfNeeded()
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const option = dialog.getByTestId('cancel-requester').locator('label').first()
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  }

  // Desmarcar, com o aviso e o perdão abertos (a janela mais alta).
  const panel = await openAppointment(page, MOBILE)
  const cancelDialog = await askToCancel(page, panel, 'patient')
  await cancelDialog.getByRole('checkbox', { name: late.waive }).click()
  await expect(cancelDialog.getByTestId('late-cancel-warning')).toBeVisible()
  await fits(cancelDialog, cancelDialog.getByTestId('appointment-status-confirm-yes'))
  await dismiss(page)

  // Remarcar mudando a hora no Editar.
  await page.getByRole('button', { name: a.panel.edit, exact: true }).click()
  const form = page.getByTestId('side-panel').last()
  await form.getByLabel(a.schedule.when.start, { exact: true }).fill('11:00')
  await form.getByRole('button', { name: a.panel.editForm.save, exact: true }).click()
  const dialog = page.getByTestId('reschedule-dialog')
  await requester(dialog, 'patient').click()
  await expect(reason(dialog)).toBeVisible()
  await fits(dialog, dialog.getByTestId('reschedule-confirm'))

  await requester(dialog, 'clinic').click()
  const confirm = confirmModal(page).getByTestId('reschedule-confirm')
  await expect(confirm).toHaveText(late.reschedule)
  await confirm.click()
  await expect
    .poll(() => rowsOf(MOBILE.n), { timeout: 20_000 })
    .toMatchObject([{ id: appt(MOBILE.n), status: 'scheduled', late_cancel: false, hhmm: '11:00' }])
})
