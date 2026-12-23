// Tarefa 1.42 (PR 2) contra o Supabase LOCAL com o seed (ver login.spec.ts): marcações em lote e
// edição do serviço. "Desta e das seguintes" (desmarcar e mudar a hora), seleção na ficha
// (desmarcar e excluir, só com agenda.delete; celular), tirar as marcações futuras da venda,
// "Tirar do pacote" e a lista de serviços da marcação avulsa. Só roda no CI (regra de 07/12);
// dados por SQL numa clínica própria. Nomes de teste e chaves de texto: docs/agentes/contrato-1.42b.md.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, confirmModal, expectConfirm } from './helpers/confirm'
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const sc = ptPT.agenda.schedule
const panel = ptPT.agenda.panel

/** Texto novo do contrato (chave pontilhada em pt-PT); falha com o nome da chave se ainda não existe. */
function msg(path: string, values: Record<string, string | number> = {}): string {
  let node: unknown = ptPT
  for (const part of path.split('.')) node = (node as Record<string, unknown> | undefined)?.[part]
  if (typeof node !== 'string') throw new Error(`texto ausente em messages/pt-PT.json: ${path}`)
  return Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), node)
}

const ORG = '1b42b000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1b42b000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-lote',
  orgName: 'Clínica E2E Lote',
  email: 'lote-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '1b42b000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'lote-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
// Muda a situação e edita, mas não tem agenda.delete.
const RECEPTION = {
  userId: '1b42b000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'lote-recepcao.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Recepção sem excluir',
  fullName: 'Rita Recepção',
}
const id = (kind: string, n: number) =>
  `1b42b000-0000-4000-8000-${kind}${String(n).padStart(11, '0')}`
const SINGLE = id('e', 1) // avulso, com pacote
const PLANO = id('e', 2) // só plano
const SO_PACOTE = id('e', 3) // só pacote
const patient = (n: number) => id('f', n)

const P_CANCEL = { n: 1, name: 'Plano Desmarca' }
const P_SHIFT = { n: 2, name: 'Plano Troca' }
const P_SELECT = { n: 3, name: 'Selecao Ficha' }
const P_NODELETE = { n: 4, name: 'Selecao Recepcao' }
const P_REMOVE = { n: 5, name: 'Venda Tirar' }
const P_PACK = { n: 6, name: 'Pacote Sair' }
const P_PLAIN = { n: 7, name: 'Avulsa Lista' }
const SALE_CANCEL = id('c', 1)
const SALE_SHIFT = id('c', 2)
const SALE_REMOVE = id('c', 3)
const SALE_PACK = id('c', 4)

const LOCAL_9H = (days: number) =>
  `((current_date + ${days})::timestamp + time '09:00') at time zone 'Europe/Lisbon'`

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PAULO.userId, RECEPTION.userId]])
}

/** Sessões semanais às 09:00 (hora de Lisboa), a partir de daqui a 7 dias. */
async function book(
  who: { n: number },
  count: number,
  kind: 'single' | 'plan' | 'package',
  sale: string | null,
  service: string,
) {
  for (let i = 0; i < count; i++) {
    await atAnyHour(ORG, () =>
      db(
        `insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
         starts_at, duration_min, charge_kind, price_cents, price_note, sale_id, created_at)
       values ($1, $2, $3, $4, ${LOCAL_9H(7 * (i + 1))}, 60, $5, $6, $7, $8, now() - interval '3 days')`,
        [
          ORG,
          patient(who.n),
          service,
          PAULO.userId,
          kind,
          kind === 'single' ? 6000 : null,
          kind === 'single' ? 'Teste de preço' : null,
          sale,
        ],
      ),
    )
  }
}

async function sell(
  saleId: string,
  who: { n: number },
  service: string,
  kind: 'plan' | 'package',
  quantity: number,
) {
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       plan_months, period_start, period_end, full_price_cents, discount_cents, total_cents,
       unit_price_cents, payment_mode, client_request_id, service_pack_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $10, $11, 'upfront', gen_random_uuid(), $12)`,
    [
      saleId,
      ORG,
      patient(who.n),
      service,
      kind,
      quantity,
      kind === 'plan' ? 3 : null,
      kind === 'plan' ? new Date().toISOString().slice(0, 10) : null,
      kind === 'plan' ? new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10) : null,
      quantity * 5000,
      5000,
      kind === 'package' ? await addPack(ORG, service, quantity, quantity * 5000) : null,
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
     select r.id, $1, k, case when k <> 'patients.appointments_view' then 'team' end,
            case when k = 'agenda.change_status' then 'free' end
       from r, unnest(array['agenda.view', 'agenda.edit', 'agenda.change_status',
                            'patients.view', 'patients.appointments_view']) k`,
    [ORG, RECEPTION.role],
  )
  await addTempPerson(RECEPTION)
  await db(
    `insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
     select $1, d, d <= 5, case when d <= 5 then '08:00'::time end, case when d <= 5 then '19:00'::time end
       from generate_series(1, 7) d
     on conflict (organization_id, weekday) do update
       set is_open = excluded.is_open, opens_at = excluded.opens_at, closes_at = excluded.closes_at`,
    [ORG],
  )
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, sells_plan, single_price_cents, plan_sessions_per_week) values
       ($2, $1, 'Fisioterapia', 60, true, true, false, 6000, null),
       ($3, $1, 'Pilates mensal', 60, false, false, true, null, 1),
       ($4, $1, 'Só pacote', 60, false, true, false, null, null)`,
    [ORG, SINGLE, PLANO, SO_PACOTE],
  )
  for (const p of [P_CANCEL, P_SHIFT, P_SELECT, P_NODELETE, P_REMOVE, P_PACK, P_PLAIN]) {
    await db(
      `insert into public.patients (id, organization_id, full_name, status)
       values ($1, $2, $3, 'active')`,
      [patient(p.n), ORG, p.name],
    )
  }
  // As vendas semeadas têm valores soltos: o gatilho de preço do plano (1.42) não vale aqui.
  await db('alter table public.sales disable trigger sales_check_pack')
  await sell(SALE_CANCEL, P_CANCEL, PLANO, 'plan', 6)
  await sell(SALE_SHIFT, P_SHIFT, PLANO, 'plan', 4)
  await sell(SALE_REMOVE, P_REMOVE, PLANO, 'plan', 5)
  await sell(SALE_PACK, P_PACK, SINGLE, 'package', 4)
  await db('alter table public.sales enable trigger sales_check_pack')
  await book(P_CANCEL, 6, 'plan', SALE_CANCEL, PLANO)
  await book(P_SHIFT, 4, 'plan', SALE_SHIFT, PLANO)
  await book(P_REMOVE, 5, 'plan', SALE_REMOVE, PLANO)
  await book(P_PACK, 1, 'package', SALE_PACK, SINGLE)
  await book(P_SELECT, 4, 'single', null, SINGLE)
  await book(P_NODELETE, 2, 'single', null, SINGLE)
  await book(P_PLAIN, 1, 'single', null, SINGLE)
  // Uma Realizada no passado (sem caixa de seleção na ficha).
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
       starts_at, duration_min, status, charge_kind, price_cents, price_note, created_at)
     values ($1, $2, $3, $4, now() - interval '10 days', 60, 'done', 'single', 6000, 'Teste de preço',
       now() - interval '20 days')`,
      [ORG, patient(P_SELECT.n), SINGLE, PAULO.userId],
    ),
  )
})
test.afterAll(cleanup)

async function login(page: Page, email = ADMIN.email) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

const rowsOf = (n: number) =>
  db<{ status: string; hhmm: string; day: string; late: boolean }>(
    `select status, to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm,
            (starts_at at time zone 'Europe/Lisbon')::date::text as day, late_cancel as late
       from public.appointments where organization_id = $1 and patient_id = $2
        and starts_at > now() order by starts_at`,
    [ORG, patient(n)],
  )

/** Abre o painel da N-ésima marcação futura do paciente, pela agenda do dia dela. */
async function openNth(page: Page, who: { n: number; name: string }, nth: number) {
  const rows = await rowsOf(who.n)
  await page.goto(`/agenda?v=day&d=${rows[nth].day}`)
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: who.name })
        .getByRole('button')
        .click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const opened = page.getByTestId('appointment-panel')
  await expect(opened).toBeVisible({ timeout: 20_000 })
  return opened
}

test('desmarcar esta e as seguintes: a janela conta, pede o motivo e as anteriores ficam', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const opened = await openNth(page, P_CANCEL, 2)
  await opened.getByTestId('appointment-more-actions').click()
  await page.getByTestId('follow-cancel').click()

  // 6 sessões; a 3ª e as 3 seguintes = 4 marcações.
  const rows = await rowsOf(P_CANCEL.n)
  const dialog = await expectConfirm(page, msg('agenda.bulk.cancelAction'))
  await expect(dialog).toContainText('4')
  await expect(dialog).toContainText(rows[2].day.split('-').reverse().join('/'))
  await expect(dialog).toContainText(rows[5].day.split('-').reverse().join('/'))
  // Motivo obrigatório: sem escolher, o botão não grava.
  await expect(
    dialog.getByRole('button', { name: msg('agenda.bulk.cancelAction'), exact: true }),
  ).toBeDisabled()
  await dialog.getByRole('radio', { name: 'Outro', exact: true }).click()
  await accept(page, msg('agenda.bulk.cancelAction'))
  await expect(page.locator('[role="dialog"][data-confirm]')).toHaveCount(0)

  await expect
    .poll(
      async () =>
        (
          await db<{ n: string }>(
            `select count(*)::text as n from public.appointments
        where organization_id = $1 and patient_id = $2 and status = 'cancelled'`,
            [ORG, patient(P_CANCEL.n)],
          )
        )[0].n,
    )
    .toBe('4')
  const after = await rowsOf(P_CANCEL.n)
  expect(after.map((r) => r.status)).toEqual([
    'scheduled',
    'scheduled',
    'cancelled',
    'cancelled',
    'cancelled',
    'cancelled',
  ])
  // Desmarcada pela clínica, 3 semanas antes: nenhuma perde a sessão.
  const lost = await db<{ n: string }>(
    `select count(*)::text as n from public.appointments
      where organization_id = $1 and patient_id = $2 and late_cancel`,
    [ORG, patient(P_CANCEL.n)],
  )
  expect(lost[0].n).toBe('0')
})

test('mudar hora e profissional desta e das seguintes mantém o dia e não mexe nas anteriores', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  const before = await rowsOf(P_SHIFT.n)
  const opened = await openNth(page, P_SHIFT, 1)
  await opened.getByTestId('appointment-more-actions').click()
  await page.getByTestId('follow-shift').click()
  const dialog = confirmModal(page)
  await expect(dialog).toBeVisible()
  await dialog.getByTestId('follow-time').fill('15:30')
  await accept(page, msg('agenda.bulk.shiftAction'))
  await expect(page.locator('[role="dialog"][data-confirm]')).toHaveCount(0)

  await expect
    .poll(async () => (await rowsOf(P_SHIFT.n)).map((r) => r.hhmm).join(','))
    .toBe('09:00,15:30,15:30,15:30')
  const after = await rowsOf(P_SHIFT.n)
  expect(after.map((r) => r.day)).toEqual(before.map((r) => r.day))
})

test('ficha: selecionar todas as futuras, desmarcar a seleção e excluir o resto (com agenda.delete)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto(`/pacientes/${patient(P_SELECT.n)}?aba=appointments`)
  const boxes = page.getByTestId('record-select')
  // 4 futuras Agendadas têm caixa; a Realizada do passado não.
  await expect(boxes).toHaveCount(4)
  await expect(page.getByTestId('record-row')).toHaveCount(5)
  await page.getByTestId('record-select-all-future').check()
  await expect(page.getByTestId('bulk-bar')).toContainText(
    msg('patients.record.bulk.selected', { count: 4 }),
  )
  await boxes.nth(3).uncheck()
  await expect(page.getByTestId('bulk-bar')).toContainText(
    msg('patients.record.bulk.selected', { count: 3 }),
  )

  await page.getByTestId('bulk-cancel').click()
  const cancel = confirmModal(page)
  await expect(cancel).toContainText('3')
  await cancel.getByRole('radio', { name: 'Outro', exact: true }).click()
  await accept(page, msg('patients.record.bulk.cancelAction'))
  await expect
    .poll(async () => (await rowsOf(P_SELECT.n)).filter((r) => r.status === 'scheduled').length)
    .toBe(1)

  // Excluir a que sobrou: a janela diz quantas e que a sessão de pacote/plano volta ao saldo.
  await page.goto(`/pacientes/${patient(P_SELECT.n)}?aba=appointments`)
  await page.getByTestId('record-select').first().check()
  await page.getByTestId('bulk-delete').click()
  await expectConfirm(page, msg('patients.record.bulk.deleteConfirm', { count: 1 }))
  await accept(page, msg('patients.record.bulk.deleteAction'))
  await expect
    .poll(async () => (await rowsOf(P_SELECT.n)).filter((r) => r.status === 'scheduled').length)
    .toBe(0)
  const left = await db<{ n: string }>(
    `select count(*)::text as n from public.appointments where organization_id = $1 and patient_id = $2`,
    [ORG, patient(P_SELECT.n)],
  )
  // 3 desmarcadas + 1 Realizada ficam; a excluída sumiu.
  expect(left[0].n).toBe('4')
})

test('ficha sem agenda.delete: Desmarcar aparece e Excluir não; celular sem rolagem lateral', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, RECEPTION.email)
  await page.goto(`/pacientes/${patient(P_NODELETE.n)}?aba=appointments`)
  await page.getByTestId('record-select-all-future').check()
  const bar = page.getByTestId('bulk-bar')
  await expect(bar).toContainText(msg('patients.record.bulk.selected', { count: 2 }))
  await expect(page.getByTestId('bulk-cancel')).toBeVisible()
  await expect(page.getByTestId('bulk-delete')).toHaveCount(0)
  // A barra fica fixa embaixo da janela e a página não rola de lado.
  const box = await bar.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y + box!.height).toBeGreaterThan(844 - 120)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

test('tirar as marcações futuras da venda: as sessões voltam ao saldo e a cobrança não muda', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await page.goto('/vendas')
  await page.getByTestId('sale-row').filter({ hasText: P_REMOVE.name }).click()
  const button = page.getByTestId('sale-remove-appointments')
  await expect(button).toContainText('5')
  await button.click()
  await expectConfirm(page, msg('sales.panel.removeAppointmentsConfirm', { count: 5 }))
  await accept(page, msg('sales.panel.removeAppointmentsAction'))
  await expect.poll(async () => (await rowsOf(P_REMOVE.n)).length).toBe(0)
  const sale = await db<{ cancelled_at: string | null; total_cents: string }>(
    'select cancelled_at::text, total_cents::text from public.sales where id = $1',
    [SALE_REMOVE],
  )
  expect(sale).toEqual([{ cancelled_at: null, total_cents: '25000' }])
})

test('Tirar do pacote: serviço travado, janela diz o que volta ao saldo e a marcação passa a avulsa', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openNth(page, P_PACK, 0)
  await page.getByRole('button', { name: panel.edit, exact: true }).click()
  const opened = page.getByTestId('side-panel').last()
  const service = opened.getByTestId('service-locked')
  await expect(service).toBeDisabled()
  await opened.getByTestId('remove-from-package').click()
  await expectConfirm(page, msg('agenda.panel.removeFromPackageAction'))
  await accept(page, msg('agenda.panel.removeFromPackageAction'))
  // Agora é avulsa: o serviço se destrava e a cobrança pede escolha.
  await expect(opened.getByTestId('service-locked')).toHaveCount(0)
  await opened.getByRole('radio', { name: sc.charge.single, exact: true }).click()
  await opened.getByRole('button', { name: panel.editForm.save, exact: true }).click()
  await expect
    .poll(
      async () =>
        (
          await db<{ kind: string; sale: string | null }>(
            `select charge_kind as kind, sale_id::text as sale from public.appointments
        where organization_id = $1 and patient_id = $2`,
            [ORG, patient(P_PACK.n)],
          )
        )[0],
    )
    .toEqual({ kind: 'single', sale: null })
})

test('marcação avulsa: a lista de serviços não traz o que é só de pacote ou plano que o paciente não tem', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page)
  await openNth(page, P_PLAIN, 0)
  await page.getByRole('button', { name: panel.edit, exact: true }).click()
  const opened = page.getByTestId('side-panel').last()
  const options = opened.getByLabel(sc.service, { exact: true }).locator('option')
  await expect(options.filter({ hasText: 'Fisioterapia' })).toHaveCount(1)
  await expect(options.filter({ hasText: 'Só pacote' })).toHaveCount(0)
  await expect(options.filter({ hasText: 'Pilates mensal' })).toHaveCount(0)
})
