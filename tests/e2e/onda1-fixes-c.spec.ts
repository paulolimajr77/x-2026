// 1.36 (correções acumuladas, parte 2), contra o Supabase LOCAL. Clínica própria; dados por SQL.
// (i) "Trocar motivo" no painel do atendimento em Falta: abre a janela da 1.27 com o motivo atual
//     escolhido; Cancelar não grava; outro motivo + Guardar mostra o novo e a situação continua
//     Falta. Perfil sem agenda.edit não vê o botão.
// (l) Convidado fora da equipe até aceitar: aparece em "Convites pendentes" com "Convite enviado",
//     não na tabela principal, e não entra na lista de profissionais do Agendar.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { accept, confirmModal, dismiss } from './helpers/confirm'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

// Servidor de desenvolvimento frio compila cada tela na primeira visita.
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG = '1360c000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1360c000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-correcoes-c',
  orgName: 'Clínica E2E Correções C',
  email: 'correcoes-c-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora C',
}
const PAULO = {
  userId: '1360c000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'correcoes-c-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Ativo',
  collaboratorType: 'health_professional' as const,
}
const VIEWER_ROLE = 'Só vê a agenda'
const VIEWER = {
  userId: '1360c000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'correcoes-c-viewer.e2e@teste.local',
  password: DEV_PASSWORD,
  role: VIEWER_ROLE,
  fullName: 'Vera Vê Agenda',
}
// Profissional de saúde convidado (ainda não aceitou), com nome: não pode aparecer no Agendar.
const GUEST = {
  userId: '1360c000-0000-4000-8000-000000000004',
  orgId: ORG,
  email: 'correcoes-c-convidada.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dra. Convidada Pendente',
  collaboratorType: 'health_professional' as const,
}
const INVITED_EMAIL = 'correcoes-c-novo.e2e@teste.local'
const SERVICE = '1360c000-0000-4000-8000-0000000000e1'
const MARIA = '1360c000-0000-4000-8000-0000000000f1'
const APPT = '1360c000-0000-4000-8000-0000000000d1'
const DAY = '2027-03-15'

const a = ptPT.agenda
const r = ptPT.agenda.reason
const T = ptPT.team
// Chaves novas da 1.36 (lidas sem tipo, para o arquivo compilar antes delas existirem).
const panelTexts = a.panel as Record<string, unknown>
const teamTexts = T as Record<string, unknown>
const CHANGE_REASON = panelTexts.changeReason as string
const pendingTexts = (teamTexts.pending ?? {}) as Record<string, string>
const PENDING_TITLE = pendingTexts.title
const PENDING_BADGE = pendingTexts.badge

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [
    [PAULO.userId, VIEWER.userId, GUEST.userId],
  ])
  await db('delete from auth.users where email = $1', [INVITED_EMAIL])
  await db(
    `delete from app.email_requests
      where email_sha256 = encode(extensions.digest(lower($1), 'sha256'), 'hex')`,
    [INVITED_EMAIL],
  )
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  // Perfil personalizado: abre a agenda e o paciente, sem agenda.edit.
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select r.id, $1, k, 'team' from r, unnest(array['agenda.view', 'patients.view']) k`,
    [ORG, VIEWER_ROLE],
  )
  await addTempPerson(PAULO)
  await addTempPerson(VIEWER)
  await addTempPerson(GUEST)
  await db(
    `update public.memberships set status = 'invited' where organization_id = $1 and user_id = $2`,
    [ORG, GUEST.userId],
  )
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       single_price_cents) values ($1, $2, 'Fisioterapia C', 60, true, 15000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, status)
     values ($1, $2, 'Maria Troca Motivo', 'active')`,
    [MARIA, ORG],
  )
  // Falta já registrada com o motivo "Esqueceu".
  await db(
    `insert into public.appointments (id, organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, status, charge_kind, status_reason_id)
     select $1, $2, $3, $4, $5, '2027-03-15T10:00:00Z', 60, 'no_show', 'courtesy', sr.id
       from public.appointment_status_reasons sr
      where sr.organization_id = $2 and sr.label = 'Esqueceu'`,
    [APPT, ORG, MARIA, SERVICE, PAULO.userId],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

async function openAppointment(page: Page) {
  await page.goto(`/agenda?v=day&d=${DAY}`)
  const side = page.getByTestId('side-panel')
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: 'Maria Troca Motivo' })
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
    await db<{ status: string; label: string | null; note: string | null; charge_kind: string }>(
      `select a.status, r.label, a.status_reason as note, a.charge_kind
         from public.appointments a
         left join public.appointment_status_reasons r on r.id = a.status_reason_id
        where a.id = $1`,
      [APPT],
    )
  )[0]

const option = (page: Page, name: string) =>
  confirmModal(page).getByRole('radio', { name, exact: true })

test('textos novos existem (pt-PT)', () => {
  expect(CHANGE_REASON).toBe('Trocar motivo')
  expect(PENDING_TITLE).toBe('Convites pendentes')
  expect(PENDING_BADGE).toBe('Convite enviado')
})

test('Falta: "Trocar motivo" abre com o atual, Cancelar não grava, Guardar troca só o motivo', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  const panel = await openAppointment(page)
  await expect(page.getByTestId('appointment-status-reason')).toContainText(
    `${a.status.no_show} · Esqueceu`,
  )

  const change = panel.getByRole('button', { name: CHANGE_REASON, exact: true })
  await change.click()
  await expect(confirmModal(page)).toBeVisible()
  await expect(option(page, 'Esqueceu')).toBeChecked()
  // 1.47 C4: janela própria; não fala em desmarcar nem em cobrança.
  await expect(confirmModal(page).getByRole('heading')).toHaveText('Trocar motivo')
  await expect(confirmModal(page)).toContainText('O estado da marcação não muda; só o motivo.')
  await expect(confirmModal(page)).not.toContainText(/desmarcad/i)
  await expect(confirmModal(page)).not.toContainText(/cobrança/i)
  await expect(confirmModal(page).getByRole('button', { name: 'Trocar motivo' })).toBeVisible()

  // Cancelar: nada muda.
  await option(page, 'Problema de saúde').click()
  await dismiss(page)
  expect(await rowOf()).toMatchObject({ status: 'no_show', label: 'Esqueceu' })
  await expect(page.getByTestId('appointment-status-reason')).toContainText(
    `${a.status.no_show} · Esqueceu`,
  )

  // Outro motivo + Guardar: o painel mostra o novo; a situação continua Falta.
  await change.click()
  await expect(option(page, 'Esqueceu')).toBeChecked()
  await option(page, 'Problema de saúde').click()
  await confirmModal(page).getByLabel(r.note, { exact: true }).fill('ligou a avisar')
  await accept(page, 'Trocar motivo')
  await expect(page.getByTestId('appointment-status-reason')).toContainText(
    `${a.status.no_show} · Problema de saúde`,
    { timeout: 20_000 },
  )
  await expect(page.getByTestId('appointment-status-reason')).toContainText('ligou a avisar')
  await expect(panel.getByRole('radio', { name: a.status.no_show, exact: true })).toBeChecked()
  expect(await rowOf()).toEqual({
    status: 'no_show',
    label: 'Problema de saúde',
    note: 'ligou a avisar',
    charge_kind: 'courtesy',
  })
})

test('perfil sem agenda.edit não vê "Trocar motivo"', async ({ page }) => {
  await login(page, VIEWER.email)
  const panel = await openAppointment(page)
  // O painel abriu e mostra o motivo: só o botão some.
  await expect(page.getByTestId('appointment-status-reason')).toContainText(a.status.no_show)
  await expect(panel.getByRole('button', { name: CHANGE_REASON, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: CHANGE_REASON, exact: true })).toHaveCount(0)
})

test('convidado fica em "Convites pendentes" e não entra no Agendar', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/equipe')
  await page.getByTestId('team-invite').click()
  const side = page.getByTestId('side-panel')
  await side.getByLabel(T.fields.email, { exact: true }).fill(INVITED_EMAIL)
  await side.getByLabel(T.fields.jobTitle, { exact: true }).fill('Fisioterapeuta')
  await side.getByTestId('type-health_professional').check()
  await side.getByLabel(T.fields.role, { exact: true }).selectOption({ label: 'Profissional' })
  await side.getByRole('button', { name: T.invite.send }).click()
  await expect(side).toHaveCount(0, { timeout: 20_000 })

  // Seção à parte, com o selo; a tabela principal não tem convidado nenhum.
  const pending = page.locator('section', {
    has: page.getByRole('heading', { name: PENDING_TITLE, exact: true }),
  })
  await expect(pending).toBeVisible()
  await expect(pending).toContainText(INVITED_EMAIL)
  await expect(pending).toContainText(GUEST.email)
  await expect(pending.getByText(PENDING_BADGE, { exact: true }).first()).toBeVisible()
  const table = page.getByTestId('team-table')
  await expect(table).toContainText(PAULO.email)
  await expect(table).not.toContainText(INVITED_EMAIL)
  await expect(table).not.toContainText(GUEST.fullName)
  await expect(table).not.toContainText(GUEST.email)
  await expect(table).not.toContainText(T.status.invited)

  // Agendar: só quem está ativo na equipe.
  await page.goto(`/agenda?v=day&d=${DAY}`)
  await page.getByRole('button', { name: a.schedule.button, exact: true }).click()
  const p = page.getByTestId('side-panel')
  await expect(p).toBeVisible()
  const professional = p.getByLabel(a.schedule.when.professional, { exact: true })
  await expect(professional.locator('option', { hasText: PAULO.fullName })).toHaveCount(1)
  await expect(professional.locator('option', { hasText: GUEST.fullName })).toHaveCount(0)
  await expect(professional.locator('option', { hasText: INVITED_EMAIL })).toHaveCount(0)
})

test('sem convidado, a seção "Convites pendentes" não aparece', async ({ page }) => {
  await db(`delete from public.memberships where organization_id = $1 and status = 'invited'`, [
    ORG,
  ])
  await login(page, ADMIN.email)
  await page.goto('/configuracoes/equipe')
  await expect(page.getByTestId('team-table')).toContainText(PAULO.email)
  await expect(page.getByRole('heading', { name: PENDING_TITLE, exact: true })).toHaveCount(0)
})
