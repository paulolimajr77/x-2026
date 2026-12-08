// Cadastro de pacientes (tarefa 1.10) contra o Supabase LOCAL com o seed (ver login.spec.ts).
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember } from './helpers/temp-member'

// Os testes mexem nos pacientes da clínica PT do seed: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const m = ptPT.patients

const TEMP = {
  userId: '19e00000-0000-4000-8000-000000000001',
  orgId: '19e00000-0000-4000-8000-00000000000a',
  slug: 'e2e-pacientes',
  orgName: 'Clínica E2E Pacientes',
  email: 'pacientes.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
}

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

// Começa sem pacientes e sem os itens que os testes criam (como postgres, só no banco local).
async function clean() {
  await db('delete from public.patients where organization_id = $1', [ORG_PT])
  await db('delete from public.lead_channels where organization_id = $1 and name = $2', [
    ORG_PT,
    'Panfleto',
  ])
  await db('delete from public.insurances where organization_id = $1 and name = $2', [
    ORG_PT,
    'Seguro de Teste',
  ])
}
test.beforeEach(clean)
test.afterAll(async () => {
  await clean()
  await removeTempMember(TEMP)
})

async function openNew(page: Page) {
  await page.getByRole('button', { name: m.new }).first().click()
  const panel = page.getByTestId('side-panel').first()
  await expect(panel).toBeVisible()
  return panel
}

async function fillQuick(page: Page, name: string, phone: string) {
  const form = page.getByTestId('patient-form')
  await form.getByLabel(m.form.fields.fullName).first().fill(name)
  await form.getByLabel(m.form.fields.phone, { exact: true }).first().fill(phone)
}

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('admin.pt cadastra Maria Silva e, com o mesmo telemóvel, João Silva como dependente', async ({
  page,
}) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/pacientes')
  await expect(page.getByTestId('empty-state')).toBeVisible()

  await openNew(page)
  await fillQuick(page, 'Maria Silva', '912 345 678')
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('912 345 678')

  await openNew(page)
  await fillQuick(page, 'João Silva', '912 345 678')
  await page.getByRole('button', { name: m.form.submit }).click()
  const dialog = page.getByTestId('duplicate-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('radio', { name: 'Maria Silva' })).toBeChecked()

  // Cancelar volta ao formulário sem gravar e sem perder o que foi digitado.
  await dialog.getByRole('button', { name: m.duplicate.cancel }).click()
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByTestId('patient-form').getByLabel(m.form.fields.fullName).first(),
  ).toHaveValue('João Silva')
  expect(
    await db('select 1 from public.patients where organization_id = $1', [ORG_PT]),
  ).toHaveLength(1)

  await page.getByRole('button', { name: m.form.submit }).click()
  // Sem o parentesco não confirma.
  await dialog.getByRole('button', { name: m.duplicate.dependent }).click()
  await expect(dialog.getByText(m.errors.relationshipRequired)).toBeVisible()
  await dialog
    .getByLabel(m.form.fields.relationship)
    .selectOption({ label: m.relationships.parent })
  await dialog.getByRole('button', { name: m.duplicate.dependent }).click()

  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(page.getByTestId('patient-row')).toHaveCount(2)
  const joao = page.getByTestId('patient-row').filter({ hasText: 'João Silva' })
  await expect(joao.getByTestId('patient-responsible')).toHaveText(
    m.table.dependentOf.replace('{name}', 'Maria Silva'),
  )

  // Busca por nome.
  await page.getByRole('searchbox', { name: m.search.label }).fill('joão')
  await page.getByRole('searchbox', { name: m.search.label }).press('Enter')
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('João Silva')

  const rows = await db<{ responsible_relationship: string | null; created_by: string | null }>(
    `select responsible_relationship, created_by from public.patients
      where organization_id = $1 and full_name = 'João Silva'`,
    [ORG_PT],
  )
  expect(rows[0].responsible_relationship).toBe('parent')
  expect(rows[0].created_by).not.toBeNull()
})

test('cadastro completo: NIF conferido, canal e subsistema novos, menor com autorização', async ({
  page,
}) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/pacientes')
  await openNew(page)
  await fillQuick(page, 'Rita Costa', '913 000 202')
  const form = page.getByTestId('patient-form')
  await form.getByRole('button', { name: m.form.full }).click()
  await form.getByLabel(m.form.fields.taxIdNif).fill('123456788')
  await form.getByLabel(m.form.fields.birthDate).fill('2020-05-10')
  await form.getByLabel(m.form.fields.guardianConsent).check()

  // Recolher não perde o que foi escrito; o erro num campo recolhido reabre.
  await form.getByRole('button', { name: m.form.full }).click()
  await expect(form.getByLabel(m.form.fields.taxIdNif)).toBeHidden()
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(form.getByText(m.errors.invalidTaxId)).toBeVisible()
  await expect(form.getByLabel(m.form.fields.taxIdNif)).toHaveValue('123456788')
  await form.getByLabel(m.form.fields.taxIdNif).fill('123456789')

  // Canal de origem novo, criado por cima do cadastro.
  await form.getByRole('button', { name: m.form.manageChannels }).click()
  const channels = page.getByTestId('channels-panel')
  await expect(channels.getByText(m.channels.keys.whatsapp)).toBeVisible()
  await page.getByRole('button', { name: m.channels.new }).click()
  await channels.getByLabel(m.channels.name).fill('Panfleto')
  await channels.getByRole('button', { name: m.channels.save }).click()
  await expect(channels.getByText('Panfleto')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(channels).toHaveCount(0)
  await form.getByLabel(m.form.fields.origin).selectOption({ label: 'Panfleto' })

  // Subsistema novo.
  await form.getByRole('button', { name: m.form.manageInsurances }).click()
  const insurances = page.getByTestId('insurances-panel')
  await expect(insurances.getByText('ADSE')).toBeVisible()
  await page.getByRole('button', { name: m.insurances.new }).click()
  await insurances.getByLabel(m.insurances.name).fill('Seguro de Teste')
  await insurances.getByRole('button', { name: m.insurances.save }).click()
  await expect(insurances.getByText('Seguro de Teste')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(insurances).toHaveCount(0)
  await form
    .getByLabel(m.form.fields.insurance, { exact: true })
    .selectOption({ label: 'Seguro de Teste' })

  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(page.getByTestId('patient-row')).toContainText('Rita Costa')

  const rows = await db(
    `select p.tax_id, to_char(p.birth_date, 'YYYY-MM-DD') as birth, c.name as channel,
            i.name as insurance, p.guardian_consent_at is not null as consent
       from public.patients p
       join public.lead_channels c on c.id = p.origin_channel_id
       join public.insurances i on i.id = p.insurance_id
      where p.organization_id = $1`,
    [ORG_PT],
  )
  expect(rows).toEqual([
    {
      tax_id: '123456789',
      birth: '2020-05-10',
      channel: 'Panfleto',
      insurance: 'Seguro de Teste',
      consent: true,
    },
  ])
})

test('responsável é sempre um titular: número de dependente oferece o titular', async ({
  page,
}) => {
  await db(
    `with maria as (
       insert into public.patients (organization_id, full_name, phone_e164)
       values ($1, 'Maria Silva', '+351912345678') returning id)
     insert into public.patients
       (organization_id, full_name, phone_e164, responsible_patient_id, responsible_relationship)
     select $1, 'João Silva', '+351913000303', id, 'parent' from maria`,
    [ORG_PT],
  )
  await login(page, 'admin.pt@teste.local')
  await page.goto('/pacientes')
  await openNew(page)
  await fillQuick(page, 'Ana Silva', '913 000 303')
  await page.getByRole('button', { name: m.form.submit }).click()
  const dialog = page.getByTestId('duplicate-dialog')
  await expect(dialog).toContainText(m.duplicate.users.replace('{names}', 'João Silva'))
  await expect(dialog.getByRole('radio')).toHaveCount(1)
  await expect(dialog.getByRole('radio', { name: 'Maria Silva' })).toBeChecked()
  await dialog.getByRole('button', { name: m.duplicate.cancel }).click()

  const form = page.getByTestId('patient-form')
  await form.getByRole('button', { name: m.form.full }).click()
  await form.getByLabel(m.form.fields.responsible).fill('Silva')
  const results = form.getByRole('list', { name: m.picker.results })
  await expect(results.getByRole('button', { name: /Maria Silva/ })).toBeVisible()
  await expect(results.getByRole('button', { name: /João Silva/ })).toHaveCount(0)

  // Sem rede, a busca avisa (em vez de ficar muda).
  await page.route('**/pacientes', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  )
  await form.getByLabel(m.form.fields.responsible).fill('Maria')
  await expect(form.getByText(m.errors.searchFailed)).toBeVisible()
})

test('data pela metade não é gravada em silêncio; pessoa coletiva não apaga o digitado', async ({
  page,
}) => {
  await login(page, 'admin.pt@teste.local')
  await page.goto('/pacientes')
  await openNew(page)
  await fillQuick(page, 'Rui Costa', '913 000 404')
  const form = page.getByTestId('patient-form')
  await form.getByRole('button', { name: m.form.full }).click()
  const birth = form.locator('input[name="birth_date"]')
  await birth.focus()
  await page.keyboard.type('10')
  expect(await birth.evaluate((el: HTMLInputElement) => el.validity.badInput)).toBe(true)
  // Recolher não esconde o aviso: o cadastro completo reabre.
  await form.getByRole('button', { name: m.form.full }).click()
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(form.getByText(m.errors.incompleteDate)).toBeVisible()
  await expect(birth).toBeVisible()
  expect(
    await db('select 1 from public.patients where organization_id = $1', [ORG_PT]),
  ).toHaveLength(0)
  await birth.fill('1990-04-03')
  await expect(form.getByText(m.errors.incompleteDate)).toHaveCount(0)

  const billingPhone = form.locator('input[name="billing_phone"]')
  const billingBirth = form.locator('input[name="billing_birth_date"]')
  // Mesmo inválido, o que ficou escondido na pessoa coletiva não trava o envio.
  await billingPhone.fill('12')
  await billingBirth.fill('1980-01-02')
  await form.getByRole('button', { name: m.form.fields.billingCompany }).click()
  await expect(billingPhone).toBeHidden()
  await form.getByRole('button', { name: m.form.fields.billingPerson }).click()
  await expect(billingPhone).toHaveValue('12')
  await expect(billingBirth).toHaveValue('1980-01-02')
  await form.getByRole('button', { name: m.form.fields.billingCompany }).click()
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  expect(
    await db(
      `select to_char(birth_date, 'YYYY-MM-DD') as birth, billing_phone_e164, billing_birth_date
         from public.patients where organization_id = $1`,
      [ORG_PT],
    ),
  ).toEqual([{ birth: '1990-04-03', billing_phone_e164: null, billing_birth_date: null }])
})

test('em 390 px não há rolagem horizontal e os alvos têm 44 px', async ({ page }) => {
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164, email)
     values ($1, $2, '+351912345678', $3)`,
    [ORG_PT, `Nome${'muitocomprido'.repeat(7)}`, `${'a'.repeat(60)}@exemplo.pt`],
  )
  await login(page, 'admin.pt@teste.local')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/pacientes')
  await expect(page.getByTestId('patient-card')).toBeVisible()
  expect(await noHorizontalScroll(page)).toBe(true)

  const panel = await openNew(page)
  await panel.getByRole('button', { name: m.form.full }).click()
  await expect(panel.getByLabel(m.form.fields.emergencyName)).toBeVisible()
  expect(await noHorizontalScroll(page)).toBe(true)

  const problems = await panel.evaluate((root) => {
    const scrollers = [...root.querySelectorAll<HTMLElement>('div')].filter(
      (el) => getComputedStyle(el).overflowY === 'auto' && el.scrollWidth > el.clientWidth,
    )
    // Chaves e caixas são pequenas de propósito: o alvo é o rótulo inteiro.
    const short = [
      ...root.querySelectorAll<HTMLElement>(
        'button:not([role="switch"]):not([role="checkbox"]), input:not([type="hidden"]):not([aria-hidden="true"]), select',
      ),
    ]
      .filter((el) => el.offsetParent !== null)
      .filter((el) => el.getBoundingClientRect().height < 43.5)
      .map((el) => el.getAttribute('aria-label') ?? el.getAttribute('name') ?? el.textContent)
    return { overflow: scrollers.length, short }
  })
  expect(problems).toEqual({ overflow: 0, short: [] })
})

test('sem patients.view não há item no menu e a tela não abre', async ({ page }) => {
  await createTempMember(TEMP)
  // Com pacientes na clínica: apagar a clínica no fim leva tudo junto.
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164)
     values ($1, 'Paciente Temporário', '+351912345678')`,
    [TEMP.orgId],
  )
  await db(
    `delete from public.role_permissions
      where organization_id = $1 and permission_key like 'patients.%'`,
    [TEMP.orgId],
  )
  await login(page, TEMP.email)
  await expect(page.getByRole('link', { name: ptPT.nav.patients })).toHaveCount(0)
  const response = await page.goto('/pacientes')
  expect(response?.status()).toBe(404)
  await expect(page.getByText('Paciente Temporário')).toHaveCount(0)
  await removeTempMember(TEMP)
})
