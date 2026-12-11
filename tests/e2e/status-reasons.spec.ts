// 1.27: motivo obrigatório em Falta e Desmarcado, e a lista de motivos da clínica em
// Configurações › Horários. Clínica própria, Supabase LOCAL.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, confirmModal, dismiss, expectConfirm } from './helpers/confirm'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

// Servidor de desenvolvimento frio compila cada tela na primeira visita.
test.describe.configure({ mode: 'serial', timeout: 90_000 })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '12700000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '12700000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-motivos',
  orgName: 'Clínica E2E Motivos',
  email: 'motivos.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: '12700000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'motivos-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '12700000-0000-4000-8000-0000000000e1'
const MARIA = '12700000-0000-4000-8000-0000000000f1'
const APPT = '12700000-0000-4000-8000-0000000000d1'
const OLD = '12700000-0000-4000-8000-0000000000d2'
const r = ptPT.agenda.reason
const a = ptPT.agenda
const s = ptPT.statusReasons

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
    `insert into public.patients (id, organization_id, full_name, status)
     values ($1, $2, 'Maria Motivo', 'active')`,
    [MARIA, ORG],
  )
  // O segundo é uma falta antiga, sem motivo (gravada direto no banco).
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind)
     values ($1, $2, $3, $4, $5, '2027-03-15T10:00:00Z', 60, 'scheduled', 'courtesy'),
            ($6, $2, $3, $4, $5, '2027-03-16T10:00:00Z', 60, 'no_show', 'courtesy')`,
    [APPT, ORG, MARIA, SERVICE, PAULO.userId, OLD],
  )
})
test.afterAll(cleanup)

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(ADMIN.email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 20_000 })
}

async function openAppointment(page: Page, day: string) {
  await page.goto(`/agenda?v=day&d=${day}`)
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: 'Maria Motivo' })
        .getByRole('button')
        .click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const panel = page.getByTestId('appointment-panel')
  await expect(panel).toBeVisible({ timeout: 20_000 })
  return panel
}

const rowOf = async () =>
  (
    await db<{ status: string; label: string | null; note: string | null }>(
      `select a.status, r.label, a.status_reason as note from public.appointments a
         left join public.appointment_status_reasons r on r.id = a.status_reason_id
        where a.id = $1`,
      [APPT],
    )
  )[0]

const option = (page: Page, name: string) =>
  confirmModal(page).getByRole('radio', { name, exact: true })

test('Falta pede o motivo; sem ele não grava', async ({ page }) => {
  await login(page)
  const panel = await openAppointment(page, '2027-03-15')
  const noShow = panel.getByRole('radio', { name: a.status.no_show, exact: true })

  await noShow.click()
  const dialog = await expectConfirm(page, 'Maria Motivo')
  await expect(dialog).toContainText(r.chargeStays)
  await expect(dialog).toContainText(r.inReports)
  const save = dialog.getByRole('button', { name: r.save, exact: true })
  await expect(save).toBeDisabled()
  await dismiss(page)
  await expect(noShow).toBeFocused()
  expect((await rowOf()).status).toBe('scheduled')

  await noShow.click()
  await option(page, 'Esqueceu').click()
  await confirmModal(page).getByLabel(r.note, { exact: true }).fill('  ligou depois  ')
  await accept(page, r.save)
  await expect(page.getByTestId('appointment-status-reason')).toContainText(
    `${a.status.no_show} · Esqueceu`,
    { timeout: 20_000 },
  )
  await expect(page.getByTestId('appointment-status-reason')).toContainText('ligou depois')
  expect(await rowOf()).toEqual({ status: 'no_show', label: 'Esqueceu', note: 'ligou depois' })

  // Desmarcado só mostra os motivos de Desmarcado.
  await panel.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  await expect(option(page, 'Outro')).toBeVisible()
  await expect(option(page, 'Esqueceu')).toHaveCount(0)
  await expect(option(page, 'Paciente excluído')).toHaveCount(0)
  await dismiss(page)
})

test('falta antiga mostra que não há motivo', async ({ page }) => {
  await login(page)
  await openAppointment(page, '2027-03-16')
  await expect(page.getByTestId('appointment-status-reason')).toContainText(r.none)
})

test('Configurações › Horários: criar, editar, arquivar e reativar um motivo', async ({ page }) => {
  await login(page)
  await page.goto('/configuracoes/horarios')
  const card = page.getByTestId('status-reasons')
  await expect(card.getByTestId('status-reason')).toHaveCount(8)

  await card.getByLabel(s.name, { exact: true }).fill('Chuva')
  await card.getByRole('button', { name: s.add, exact: true }).click()
  await expect(card.getByTestId('status-reason')).toHaveCount(9, { timeout: 20_000 })

  await card.getByRole('button', { name: 'Mudar o nome de Chuva', exact: true }).click()
  const editing = card.getByTestId('status-reason').last()
  await editing.getByLabel(s.name, { exact: true }).fill('Temporal')
  await editing.getByRole('button', { name: s.save, exact: true }).click()
  const archive = card.getByRole('button', { name: 'Arquivar Temporal', exact: true })
  await expect(archive).toBeVisible({ timeout: 20_000 })

  await archive.click()
  await expectConfirm(page, 'Temporal')
  await dismiss(page)
  await expect(card.getByTestId('status-reason-archived')).toHaveCount(0)
  await archive.click()
  await accept(page, ptPT.confirmations.reasonArchive.yes)
  const archived = card.getByTestId('status-reason-archived').filter({ hasText: 'Temporal' })
  await expect(archived).toBeVisible({ timeout: 20_000 })
  await archived.getByRole('button', { name: 'Reativar Temporal', exact: true }).click()
  await accept(page, ptPT.confirmations.reasonRestore.yes)
  await expect(archive).toBeVisible({ timeout: 20_000 })

  // O novo motivo aparece na janela da Falta.
  const panel = await openAppointment(page, '2027-03-16')
  await panel.getByRole('radio', { name: a.status.scheduled, exact: true }).click()
  await accept(page, ptPT.confirmations.appointmentStatus.yes)
  await expect(page.getByTestId('appointment-status-reason')).toHaveCount(0, { timeout: 20_000 })
  await panel.getByRole('radio', { name: a.status.no_show, exact: true }).click()
  await expect(option(page, 'Temporal')).toBeVisible()
  await dismiss(page)
})

test('Editar: trocar para Desmarcado abre a janela e dá para trocar o motivo', async ({ page }) => {
  await login(page)
  await openAppointment(page, '2027-03-15')
  // "Editar" fica no rodapé do painel lateral, fora do corpo do atendimento.
  await page.getByRole('button', { name: a.panel.edit, exact: true }).click()
  const form = page.getByTestId('side-panel').last()
  await form.getByRole('button', { name: a.schedule.more, exact: true }).click()
  await form.getByRole('radio', { name: a.status.cancelled, exact: true }).click()
  // Desmarcar também pergunta quem pediu (1.34), inclusive ao trocar o motivo antes de salvar.
  await option(page, a.late.clinic).click()
  await option(page, 'Outro').click()
  await accept(page, r.save)
  await form.getByRole('button', { name: r.change, exact: true }).click()
  await option(page, a.late.clinic).click()
  await option(page, 'Problema de saúde').click()
  await accept(page, r.save)
  await form.getByRole('button', { name: a.panel.editForm.save, exact: true }).click()
  await expect
    .poll(async () => (await rowOf()).label, { timeout: 20_000 })
    .toBe('Problema de saúde')
})

test('celular (390 px): a janela do motivo cabe e os alvos têm 44 px', async ({ page }) => {
  await login(page)
  // Só depois de entrar: no celular o nome da clínica, que o login espera, fica no menu.
  await page.setViewportSize({ width: 390, height: 780 })
  const panel = await openAppointment(page, '2027-03-15')
  // O teste do Editar deixou o atendimento Desmarcado: aqui abre a janela da Falta.
  await panel.getByRole('radio', { name: a.status.no_show, exact: true }).click()
  await expect(option(page, 'Outro')).toBeVisible()
  const box = await confirmModal(page).boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(780)
  const line = confirmModal(page).locator('label', { hasText: 'Outro' })
  await expect.poll(async () => (await line.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  const save = confirmModal(page).getByRole('button', { name: r.save, exact: true })
  await save.scrollIntoViewIfNeeded()
  await expect.poll(async () => (await save.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await dismiss(page)
})
