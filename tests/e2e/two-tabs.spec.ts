// Duas abas, duas clínicas (correção 1.24-fix) contra o Supabase LOCAL (ver login.spec.ts).
// Quem é de duas clínicas abre uma tela na clínica A, troca para B em outra aba e envia o que
// estava na primeira: nada pode ser gravado, nem na A nem na B.
// Usa pessoa e clínicas próprias: nenhum usuário do seed muda.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

// Os testes mexem nas mesmas clínicas: um de cada vez.
test.describe.configure({ mode: 'serial' })

const CHANGED = 'A clínica ativa mudou. Recarregue a página.'
const PASSWORD = 'senha-dev-local-123'
const ROOM = 'e124f000-0000-4000-8000-0000000000f1'

const A: TempMember = {
  userId: 'e124f000-0000-4000-8000-000000000001',
  orgId: 'e124f000-0000-4000-8000-00000000000a',
  slug: 'e2e-duas-abas-a',
  orgName: 'Duas Abas A',
  email: 'duas.abas@teste124f.local',
  password: PASSWORD,
  role: 'admin',
}
const B: TempMember = {
  userId: 'e124f000-0000-4000-8000-000000000002',
  orgId: 'e124f000-0000-4000-8000-00000000000b',
  slug: 'e2e-duas-abas-b',
  orgName: 'Duas Abas B',
  email: 'dona.b@teste124f.local',
  password: PASSWORD,
  role: 'admin',
}
const ORGS = [A.orgId, B.orgId]

/** Tudo o que estas telas gravam, das duas clínicas (sem as colunas de data de alteração). */
async function snapshot() {
  const tables = [
    'clinic_appearance',
    'clinic_profiles',
    'business_hours',
    'clinic_holidays',
    'org_settings',
    'org_payment_methods',
    'rooms',
    'services',
    'memberships',
  ]
  const result: Record<string, unknown[]> = {}
  for (const table of tables) {
    result[table] = await db(
      `select to_jsonb(x) - 'updated_at' - 'created_at' as row from public.${table} x
        where x.organization_id = any($1::uuid[]) order by 1`,
      [ORGS],
    )
  }
  return result
}

test.beforeEach(async () => {
  for (const member of [A, B]) await createTempMember(member)
  // A pessoa de A também administra B.
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'administrative', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.is_protected`,
    [B.orgId, A.userId],
  )
  // Segunda-feira abre em horas diferentes: dá para saber de qual clínica é o que está na tela.
  for (const [orgId, opens] of [
    [A.orgId, '07:00'],
    [B.orgId, '10:00'],
  ]) {
    await db(
      `update public.business_hours set is_open = true, opens_at = $2, closes_at = '19:00'
        where organization_id = $1 and weekday = 1`,
      [orgId, opens],
    )
  }
  await db(`insert into public.rooms (id, organization_id, name) values ($1, $2, 'Sala da A')`, [
    ROOM,
    A.orgId,
  ])
})

test.afterAll(async () => {
  for (const member of [A, B]) await removeTempMember(member)
})

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(A.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(A.orgName)
}

/** Abre outra aba da mesma sessão e troca a clínica ativa por ela. */
async function switchInOtherTab(context: BrowserContext, to: TempMember) {
  const other = await context.newPage()
  await other.goto('/')
  await other.getByTestId('clinic-switcher').click()
  await other.getByRole('button', { name: to.orgName }).click()
  await expect(other.getByTestId('active-clinic-name')).toHaveText(to.orgName)
  await other.close()
}

const refused = (scope: Page | ReturnType<Page['getByTestId']>) =>
  scope.getByRole('alert').filter({ hasText: CHANGED })

test('Aparência: guardar depois da troca é recusado e nada se perde', async ({ page, context }) => {
  await login(page)
  await page.goto('/configuracoes/aparencia')
  await page.getByTestId('option-theme-dark').click()
  await page.getByTestId('option-radius-round').click()
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await page.getByRole('button', { name: ptPT.appearance.save, exact: true }).click()

  await expect.soft(refused(page)).toBeVisible()
  expect(await snapshot()).toEqual(before)
  await expect(page.getByTestId('option-theme-dark').getByRole('radio')).toBeChecked()
  await expect(page.getByTestId('option-radius-round').getByRole('radio')).toBeChecked()
})

test('Dados da clínica: o painel aberto na A não grava na B', async ({ page, context }) => {
  const t = ptPT.clinicProfile
  await login(page)
  await page.goto('/configuracoes')
  await page.getByTestId('card-contact').getByRole('button', { name: t.edit, exact: true }).click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(t.labels.email, { exact: true }).fill('contacto@clinica-a.local')
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await panel.getByRole('button', { name: t.save, exact: true }).click()

  await expect.soft(refused(panel)).toBeVisible()
  expect(await snapshot()).toEqual(before)
  await expect(panel.getByLabel(t.labels.email, { exact: true })).toHaveValue(
    'contacto@clinica-a.local',
  )
})

test('Horários: guardar os sete dias depois da troca é recusado', async ({ page, context }) => {
  await login(page)
  await page.goto('/configuracoes/horarios')
  await page.getByTestId('day-1').locator('summary').click()
  await page.locator('#opens_1').fill('06:15')
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await page.getByRole('button', { name: ptPT.hours.hoursCard.save, exact: true }).click()

  await expect.soft(refused(page)).toBeVisible()
  expect(await snapshot()).toEqual(before)
  await expect(page.locator('#opens_1')).toHaveValue('06:15')
})

test('botões (confirmar horários, retirar feriado) não agem na outra clínica', async ({
  page,
  context,
}) => {
  await login(page)
  await page.goto('/configuracoes/horarios')
  const confirm = page.getByRole('button', { name: ptPT.hours.confirm.button })
  await expect(confirm).toBeVisible()
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await confirm.click()
  await expect.soft(refused(page)).toBeVisible()
  expect(await snapshot()).toEqual(before)

  const holidays = page.getByTestId('card-holidays')
  await holidays.getByRole('button', { name: ptPT.hours.holidays.remove }).first().click()
  await accept(page, ptPT.confirmations.holidayRemove.yes)
  await expect.soft(refused(holidays)).toBeVisible()
  expect(await snapshot()).toEqual(before)
})

test('botões (desligar forma de pagamento, arquivar sala) não agem na outra clínica', async ({
  page,
  context,
}) => {
  await login(page)
  await page.goto('/configuracoes/pagamentos')
  const remove = page.getByTestId('payment-list').getByRole('switch').first()
  await expect(remove).toBeVisible()
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await remove.click()
  await accept(page, ptPT.confirmations.paymentOff.yes)
  await expect.soft(refused(page)).toBeVisible()
  expect(await snapshot()).toEqual(before)

  await switchInOtherTab(context, A)
  await page.goto('/configuracoes/salas')
  await page.getByTestId('room-menu').click()
  await page.getByTestId('room-archive').click()
  await switchInOtherTab(context, B)
  await accept(page, ptPT.confirmations.roomArchive.yes)
  await expect(page.getByRole('alert').filter({ hasText: CHANGED })).toBeVisible()
  expect(await snapshot()).toEqual(before)
})

test('Formas de pagamento: criar depois da troca é recusado e o nome fica', async ({
  page,
  context,
}) => {
  const t = ptPT.paymentSettings
  await login(page)
  await page.goto('/configuracoes/pagamentos')
  await page.getByTestId('payment-new').click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(t.panel.name, { exact: true }).fill('Cheque da A')
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await panel.getByRole('button', { name: t.panel.save, exact: true }).click()

  await expect.soft(refused(panel)).toBeVisible()
  expect(await snapshot()).toEqual(before)
  await expect(panel.getByLabel(t.panel.name, { exact: true })).toHaveValue('Cheque da A')
})

test('a tela redesenhada depois da troca não leva o rascunho da A para a B', async ({
  page,
  context,
}) => {
  await login(page)
  await page.goto('/configuracoes/horarios')
  await page.getByTestId('day-1').locator('summary').click()
  await page.locator('#opens_1').fill('06:15')
  const before = await snapshot()

  await switchInOtherTab(context, B)
  // O ícone do tema grava um cookie e o Next redesenha esta aba, já com a clínica B.
  await page.getByTestId('theme-toggle').filter({ visible: true }).click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(B.orgName)

  // O formulário recomeçou com os dados da B: o rascunho da A foi descartado.
  await page.getByTestId('day-1').locator('summary').click()
  await expect(page.locator('#opens_1')).toHaveValue('10:00')
  expect(await snapshot()).toEqual(before)
})

test('navega, edita, alterna o tema, guarda: segue recusado até recarregar a página', async ({
  page,
  context,
}) => {
  await login(page)
  await page.goto('/configuracoes/salas')
  const before = await snapshot()

  await switchInOtherTab(context, B)
  // Sem recarregar: a página já vem da B, o menu continua o da A.
  await page.getByTestId('settings-nav-hours').click()
  await expect(refused(page).first()).toBeVisible()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(A.orgName)
  await page.getByTestId('day-1').locator('summary').click()
  await page.locator('#opens_1').fill('06:15')

  // O ícone do tema redesenha menu e página na B, sem remontar o formulário.
  await page.getByTestId('theme-toggle').filter({ visible: true }).click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(B.orgName)
  // O aviso continua na tela e o que foi escrito durante o desencontro não vira gravável.
  await expect.soft(refused(page).first()).toBeVisible()
  const save = page.getByRole('button', { name: ptPT.hours.hoursCard.save, exact: true })
  await save.click()
  await expect.soft(refused(page)).toHaveCount(2) // aviso da página e recusa do envio
  expect(await snapshot()).toEqual(before)

  // Ir a outra tela e voltar não desfaz a recusa.
  await page.getByTestId('settings-nav-rooms').click()
  await expect(page.getByRole('heading', { level: 1, name: ptPT.rooms.title })).toBeVisible()
  await page.getByTestId('settings-nav-hours').click()
  await expect(page.getByRole('heading', { level: 1, name: ptPT.hours.title })).toBeVisible()
  await expect(refused(page)).toHaveCount(1)
  await page.getByRole('button', { name: ptPT.hours.confirm.button }).click()
  await expect(refused(page)).toHaveCount(2)
  expect(await snapshot()).toEqual(before)

  // Só o carregamento completo libera, e já sem o rascunho.
  await page.reload()
  await expect(refused(page)).toHaveCount(0)
  await page.getByTestId('day-1').locator('summary').click()
  await expect(page.locator('#opens_1')).toHaveValue('10:00')
})

test('trocar de clínica na própria aba não trava a gravação', async ({ page }) => {
  await login(page)
  await page.goto('/configuracoes/salas')
  await page.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: B.orgName }).click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(B.orgName)

  // Sem carregar a página de novo: pelo menu.
  await page.getByTestId('sidebar-desktop').locator('a[href="/configuracoes"]').click()
  await page.getByTestId('settings-nav-rooms').click()
  await expect(page.getByRole('heading', { level: 1, name: ptPT.rooms.title })).toBeVisible()
  await expect(refused(page)).toHaveCount(0)
  await page.getByTestId('room-new').first().click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala trocada aqui')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel).toHaveCount(0)
  expect(
    await db(
      'select organization_id from public.rooms where name = $1 and organization_id = any($2)',
      ['Sala trocada aqui', ORGS],
    ),
  ).toEqual([{ organization_id: B.orgId }])
})

test('navegar sem recarregar depois da troca: o menu ainda é da A, e nada é gravado', async ({
  page,
  context,
}) => {
  await login(page)
  await page.goto('/configuracoes/aparencia')
  const before = await snapshot()

  await switchInOtherTab(context, B)
  await page.getByTestId('settings-nav-rooms').click()
  await expect(page.getByRole('heading', { level: 1, name: ptPT.rooms.title })).toBeVisible()
  // A casca (menu) não foi redesenhada: a pessoa acha que ainda está na A.
  await expect(page.getByTestId('active-clinic-name')).toHaveText(A.orgName)
  await expect.soft(refused(page).first()).toBeVisible()

  await page.getByTestId('room-new').first().click()
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala pensada para a A')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect.soft(refused(panel)).toBeVisible()
  await expect(panel.getByLabel(ptPT.rooms.fields.name)).toHaveValue('Sala pensada para a A')
  expect(await snapshot()).toEqual(before)

  // Recarregou: casca e tela são da B, e a gravação volta a funcionar.
  await page.reload()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(B.orgName)
  await expect(refused(page)).toHaveCount(0)
  await page.getByTestId('room-new').first().click()
  await panel.getByLabel(ptPT.rooms.fields.name).fill('Sala da B')
  await panel.getByRole('button', { name: ptPT.rooms.save }).click()
  await expect(panel).toHaveCount(0)
  expect(
    await db(
      'select organization_id from public.rooms where name = $1 and organization_id = any($2)',
      ['Sala da B', ORGS],
    ),
  ).toEqual([{ organization_id: B.orgId }])
})
