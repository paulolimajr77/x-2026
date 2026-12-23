// Correções acumuladas da Onda 1 (tarefa 1.30) e o cinza do quadro em feriado (1.28), contra o
// Supabase LOCAL (ver login.spec.ts). Clínica própria; março de 2027 (Lisboa ainda em UTC).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { confirmModal, accept } from './helpers/confirm'
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const a = ptPT.agenda
const ORG = '13000000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '13000000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-onda1-correcoes',
  orgName: 'Clínica E2E Correções',
  email: 'correcoes-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '13000000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'correcoes-paulo.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '13000000-0000-4000-8000-0000000000e1'
const OTHER_SERVICE = '13000000-0000-4000-8000-0000000000e2'
const ROOM_ON = '13000000-0000-4000-8000-0000000000a1'
const ROOM_OFF = '13000000-0000-4000-8000-0000000000a2'
const MARIA = '13000000-0000-4000-8000-0000000000f1'
const RUI = '13000000-0000-4000-8000-0000000000f2'
const PACOTE = '13000000-0000-4000-8000-0000000000f3'
const SALE = '13000000-0000-4000-8000-0000000000d1'
const appt = (n: number) => `13000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = $1', [PAULO.userId])
}

async function book(
  n: number,
  patient: string,
  startsAt: string,
  extra: { room?: string; status?: string } = {},
) {
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, room_id, starts_at, duration_min, charge_kind, status)
     values ($1, $2, $3, $4, $5, $6, $7, 60, 'courtesy', $8)`,
    [
      appt(n),
      ORG,
      patient,
      SERVICE,
      PAULO.userId,
      extra.room ?? null,
      startsAt,
      extra.status ?? 'scheduled',
    ],
  )
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PAULO)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $3, 'Fisioterapia', 60, true, true, 15000),
            ($2, $3, 'Acupuntura', 60, true, true, 9000)`,
    [SERVICE, OTHER_SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name) values
       ($2, $1, 'Maria Correções'), ($3, $1, 'Rui Excluído'), ($4, $1, 'Pia Pacote')`,
    [ORG, MARIA, RUI, PACOTE],
  )
  await db(
    `insert into public.clinic_holidays (organization_id, kind, name, month, day)
     values ($1, 'custom', 'Feriado da Casa', 3, 24)`,
    [ORG],
  )
  await db(
    `insert into public.rooms (id, organization_id, name, capacity, archived_at)
     values ($1, $3, 'Sala Ativa', 1, null), ($2, $3, 'Sala Velha', 1, now())`,
    [ROOM_ON, ROOM_OFF, ORG],
  )
  await book(1, MARIA, '2027-03-11T09:00:00Z', { room: ROOM_ON })
  // A sala arquivada só aparece no dia em que ainda tem atendimento.
  await db('update public.rooms set archived_at = null where id = $1', [ROOM_OFF])
  await book(2, MARIA, '2027-03-11T14:00:00Z', { room: ROOM_OFF })
  await db('update public.rooms set archived_at = now() where id = $1', [ROOM_OFF])
  await book(3, RUI, '2027-03-12T09:00:00Z', { status: 'cancelled' })

  // Pacote de duas sessões (o menor pack), usadas há 200 e 207 dias: "Pacote terminado" no topo da
  // fila de retorno.
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 2, 30000, 0, 30000, 15000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, PACOTE, SERVICE, await addPack(ORG, SERVICE, 2, 30000)],
  )
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status, sale_id)
     values ($1, $2, $3, $4, now() - interval '200 days', 60, 'package', 'done', $5),
            ($1, $2, $3, $4, now() - interval '207 days', 60, 'package', 'done', $5)`,
      [ORG, PACOTE, SERVICE, PAULO.userId, SALE],
    ),
  )
  // Mais 55 pessoas na fila, para haver segunda página.
  await db(
    `insert into public.patients (id, organization_id, full_name)
     select ('13000000-0000-4000-8000-000000002' || lpad(n::text, 3, '0'))::uuid, $1,
            'Fila ' || lpad(n::text, 3, '0')
       from generate_series(1, 55) n`,
    [ORG],
  )
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status)
     select $1, ('13000000-0000-4000-8000-000000002' || lpad(n::text, 3, '0'))::uuid, $2, $3,
            now() - interval '100 days' - n * interval '1 hour', 30, 'courtesy', 'done'
       from generate_series(1, 55) n`,
      [ORG, SERVICE, PAULO.userId],
    ),
  )
})

test.afterAll(cleanup)

async function login(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

test('no feriado o quadro "+ Agendar" sai em cinza e diz que é feriado', async ({ page }) => {
  await login(page)
  const hover = async (day: string) => {
    await page.goto(`/agenda?v=day&d=${day}`)
    const slot = page.getByTestId('agenda-hover-slot')
    await expect(async () => {
      await page
        .getByTestId('agenda-column')
        .first()
        .hover({ position: { x: 40, y: 100 } })
      await expect(slot).toBeVisible({ timeout: 1000 })
    }).toPass()
    return {
      slot,
      background: await slot.evaluate((el) => getComputedStyle(el).backgroundColor),
    }
  }

  const normal = await hover('2027-03-23')
  await expect(normal.slot).not.toHaveAttribute('data-warning', /.+/)
  const holiday = await hover('2027-03-24')
  await expect(holiday.slot).toHaveAttribute('data-warning', 'holiday')
  await expect(holiday.slot).toContainText(a.grid.holiday)
  expect(holiday.background).not.toBe(normal.background)
})

test('mover para uma sala arquivada avisa e não grava', async ({ page }) => {
  await login(page)
  await page.goto('/agenda?v=rooms&d=2027-03-11')
  const card = page.locator(`[data-column="${ROOM_ON}"]`).getByTestId('appointment-card')
  await expect(async () => {
    await card.getByRole('button').focus()
    await page.keyboard.press(' ')
    await expect(page.getByTestId('agenda-cursor')).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press(' ')
  await expect(page.getByTestId('agenda-move-error')).toHaveText(a.schedule.errors.roomArchived)
  const rows = await db<{ room_id: string }>(
    'select room_id from public.appointments where id = $1 and organization_id = $2',
    [appt(1), ORG],
  )
  expect(rows[0].room_id).toBe(ROOM_ON)
})

test('reabrir o desmarcado de um paciente excluído diz o motivo', async ({ page }) => {
  await login(page)
  await page.goto('/agenda?v=day&d=2027-03-12')
  const panel = page.getByTestId('appointment-panel')
  await expect(async () => {
    await page
      .getByTestId('appointment-card')
      .filter({ hasText: 'Rui Excluído' })
      .getByRole('button')
      .click({ timeout: 2000 })
    await expect(panel).toBeVisible({ timeout: 2000 })
  }).toPass()
  // Excluído por outra pessoa com o painel já aberto (depois ele some da agenda).
  await db('update public.patients set archived_at = now() where id = $1', [RUI])
  await panel.getByRole('radio', { name: a.status.scheduled, exact: true }).click()
  await expect(confirmModal(page)).toBeVisible()
  await accept(page, ptPT.confirmations.appointmentStatus.yes)
  await expect(panel).toContainText(a.schedule.errors.patientArchived)
})

test('a fila tem 50 por página e "Vender novo pacote" abre com paciente e serviço', async ({
  page,
}) => {
  await login(page)
  await page.goto('/pacientes/retorno')
  await expect(page.getByTestId('return-row')).toHaveCount(50)

  await page.getByTestId('return-sell-package').click()
  const sale = page.getByTestId('side-panel')
  await expect(sale).toContainText('Pia Pacote')
  await expect(sale.locator('select[id$="-service"]')).toHaveValue(SERVICE)
  await page.keyboard.press('Escape')

  await page.locator('a[rel="next"]').click()
  await expect(page.getByTestId('return-row')).toHaveCount(6)
})
