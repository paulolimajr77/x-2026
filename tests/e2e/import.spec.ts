// Importar pacientes por planilha (1.23) contra o Supabase LOCAL (ver login.spec.ts). Usa
// clínica e pessoas próprias, apagadas no fim.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

const PASSWORD = 'senha-dev-local-123'
const ADMIN: TempMember = {
  userId: 'e3300000-0000-4000-8000-000000000001',
  orgId: 'e3300000-0000-4000-8000-00000000000a',
  slug: 'e2e-importar',
  orgName: 'Clínica da Importação',
  email: 'admin@teste330e.local',
  password: PASSWORD,
  role: 'admin',
}
const PROFESSIONAL = {
  userId: 'e3300000-0000-4000-8000-000000000002',
  orgId: ADMIN.orgId,
  email: 'prof@teste330e.local',
  password: PASSWORD,
  role: 'Profissional',
}
const t = ptPT.patientImport
const FIXTURE = fileURLToPath(new URL('./fixtures/pacientes-pt.csv', import.meta.url))

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ADMIN.orgId])
  await db('select app.seed_clinic_defaults($1)', [ADMIN.orgId])
  await addTempPerson(PROFESSIONAL)
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164)
     values ($1, 'Maria Já Registada', '+351912345600')`,
    [ADMIN.orgId],
  )
})

test.afterAll(async () => {
  await removeTempMember(PROFESSIONAL)
  await removeTempMember(ADMIN)
})

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

async function openFileStep(page: Page) {
  await page.goto('/configuracoes/importar')
  await page.getByRole('button', { name: t.origin.choose }).click()
  await expect(page.getByTestId('import-drop')).toBeVisible()
}

const cards = async (page: Page, expected: [string, number][]) => {
  for (const [status, count] of expected) {
    await expect(page.getByTestId(`import-card-${status}`).locator('span').first()).toHaveText(
      String(count),
    )
  }
}

test('envia, confere e importa só o que pode entrar', async ({ page }) => {
  test.slow() // no servidor de desenvolvimento, cada tela compila na primeira visita
  await signIn(page, ADMIN.email)
  await openFileStep(page)

  const template = await page.request.get('/configuracoes/importar/modelo?formato=csv')
  expect(template.status()).toBe(200)
  expect(await template.text()).toContain(`${t.columns.name} *;${t.columns.phone} *;`)
  const sheet = await page.request.get('/configuracoes/importar/modelo')
  expect((await sheet.body()).subarray(0, 2).toString()).toBe('PK')

  await page.locator('input[type="file"]').setInputFiles(FIXTURE)
  await cards(page, [
    ['ready', 1],
    ['warning', 0],
    ['error', 1],
    ['duplicate', 1],
  ])
  // O documento aparece mascarado.
  await expect(page.getByRole('cell', { name: /\*{6}789/ })).toBeVisible()
  await expect(page.getByText('123456789')).toHaveCount(0)
  await page.getByTestId('import-card-error').click()
  await expect(page.getByText(t.reasons.invalid_phone)).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: t.review.report }).click()
  const report = readFileSync(await (await download).path(), 'utf8')
  expect(report).toContain(`3;${t.status.error};${t.reasons.invalid_phone}`)
  expect(report).toContain(`4;${t.status.duplicate};${t.reasons.duplicate}`)

  // Nada foi gravado antes de confirmar.
  const before = await db('select 1 from public.patients where organization_id = $1', [ADMIN.orgId])
  expect(before).toHaveLength(1)

  await page.getByRole('button', { name: t.review.confirm.replace('{count}', '1') }).click()
  await expect(page.getByTestId('import-done')).toContainText('1 paciente importado')
  await page.getByRole('link', { name: t.done.view }).click()
  await expect(page.getByText('Joana Importada').first()).toBeVisible()

  const [saved] = await db<{ channel: string; created_by: string }>(
    `select c.default_key as channel, p.created_by
       from public.patients p
       join public.lead_channels c on c.id = p.origin_channel_id
      where p.organization_id = $1 and p.full_name = 'Joana Importada'`,
    [ADMIN.orgId],
  )
  expect(saved).toEqual({ channel: 'instagram', created_by: ADMIN.userId })
  const jobs = await db(
    `select rows_total, rows_imported, rows_skipped, rows_error
       from public.import_jobs where organization_id = $1`,
    [ADMIN.orgId],
  )
  expect(jobs).toEqual([{ rows_total: 3, rows_imported: 1, rows_skipped: 1, rows_error: 1 }])
})

test('arquivo grande (3000 linhas, acima de 1 MB) é revisto e importado', async ({ page }) => {
  test.slow()
  await signIn(page, ADMIN.email)
  await openFileStep(page)
  const complaint = 'x'.repeat(450)
  const csv = [
    'Nome;Telemóvel;Queixa principal',
    ...Array.from({ length: 3000 }, (_, i) => `Lote ${i};93${String(1000000 + i)};${complaint}`),
  ].join('\n')
  expect(csv.length).toBeGreaterThan(1024 * 1024)
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'lote.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await cards(page, [
    ['ready', 3000],
    ['error', 0],
  ])
  await page.getByRole('button', { name: t.review.confirm.replace('{count}', '3000') }).click()
  await expect(page.getByTestId('import-done')).toContainText(/3\s?000 pacientes importados/, {
    timeout: 60_000,
  })
})

test('com system.import mas pacientes "só os meus": sem item, sem tela, sem modelo', async ({
  page,
}) => {
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, r.organization_id, 'system.import'
       from public.roles r where r.organization_id = $1 and r.name = 'Profissional'`,
    [ADMIN.orgId],
  )
  await signIn(page, PROFESSIONAL.email)
  await expect(page.locator('a[href="/configuracoes"]')).toHaveCount(0)
  await expect(page.locator('a[href="/configuracoes/importar"]')).toHaveCount(0)
  expect((await page.goto('/configuracoes/importar'))?.status()).toBe(404)
  expect((await page.request.get('/configuracoes/importar/modelo')).status()).toBe(404)
})
