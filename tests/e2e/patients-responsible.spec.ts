// Responsável que ainda não é paciente (cadastrado na hora) e atalho "Usar os dados do
// responsável" na faturação (tarefa 1.10-fix), contra o Supabase LOCAL com o seed.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'

// Os testes mexem nos pacientes da clínica PT do seed: um de cada vez.
test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const m = ptPT.patients

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill('admin.pt@teste.local')
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

async function clean() {
  await db('delete from public.patients where organization_id = $1', [ORG_PT])
}
test.beforeEach(clean)
test.afterAll(clean)

// Abre o cadastro completo de um paciente novo, com nome e telemóvel preenchidos.
async function openChild(page: Page, name: string, phone: string) {
  await login(page)
  await page.goto('/pacientes')
  await page.getByRole('button', { name: m.new }).first().click()
  const form = page.getByTestId('patient-form')
  await form.getByLabel(m.form.fields.fullName).first().fill(name)
  await form.getByLabel(m.form.fields.phone, { exact: true }).first().fill(phone)
  await form.getByRole('button', { name: m.form.full }).click()
  return form
}

test('responsável que não é paciente: cadastrado ali mesmo e já escolhido', async ({ page }) => {
  const form = await openChild(page, 'Tiago Lima', '913 111 222')
  await form.getByLabel(m.form.fields.responsible).fill('Sandra Lima')
  await expect(form.getByText(m.picker.none)).toBeVisible()
  await form.getByRole('button', { name: m.picker.create.replace('{name}', 'Sandra Lima') }).click()

  const mini = form.getByTestId('new-responsible')
  await expect(mini.getByLabel(m.newResponsible.name)).toHaveValue('Sandra Lima')
  // Enter no mini-cadastro não envia o cadastro do paciente.
  await mini.getByLabel(m.newResponsible.phone).fill('912 345 670')
  await mini.getByLabel(m.newResponsible.phone).press('Enter')
  await expect(page.getByTestId('side-panel')).toBeVisible()
  expect(
    await db('select 1 from public.patients where organization_id = $1', [ORG_PT]),
  ).toHaveLength(0)

  await mini.getByRole('button', { name: m.newResponsible.save }).click()
  await expect(mini).toHaveCount(0)
  await expect(
    form.getByRole('button', { name: m.picker.remove.replace('{name}', 'Sandra Lima') }),
  ).toBeVisible()

  await form.getByLabel(m.form.fields.relationship).selectOption({ label: m.relationships.parent })
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  const rows = await db<{ full_name: string; phone_e164: string; responsible: string | null }>(
    `select p.full_name, p.phone_e164, r.full_name as responsible
       from public.patients p left join public.patients r on r.id = p.responsible_patient_id
      where p.organization_id = $1 order by p.full_name`,
    [ORG_PT],
  )
  expect(rows).toEqual([
    { full_name: 'Sandra Lima', phone_e164: '+351912345670', responsible: null },
    { full_name: 'Tiago Lima', phone_e164: '+351913111222', responsible: 'Sandra Lima' },
  ])
})

test('telemóvel já registado: oferece escolher a pessoa, sem gravar outra', async ({ page }) => {
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164)
     values ($1, 'Sandra Lima', '+351912345670')`,
    [ORG_PT],
  )
  const form = await openChild(page, 'Tiago Lima', '913 111 222')
  // Pesquisa por outro nome: a pessoa só descobre que já existe pelo telemóvel.
  await form.getByLabel(m.form.fields.responsible).fill('Sandra Costa')
  await form
    .getByRole('button', { name: m.picker.create.replace('{name}', 'Sandra Costa') })
    .click()
  const mini = form.getByTestId('new-responsible')
  await mini.getByLabel(m.newResponsible.phone).fill('912 345 670')
  await mini.getByRole('button', { name: m.newResponsible.save }).click()
  await expect(mini.getByText(m.newResponsible.phoneInUse)).toBeVisible()
  await mini
    .getByRole('button', { name: m.newResponsible.choose.replace('{name}', 'Sandra Lima') })
    .click()

  await expect(mini).toHaveCount(0)
  await expect(
    form.getByRole('button', { name: m.picker.remove.replace('{name}', 'Sandra Lima') }),
  ).toBeVisible()
  expect(
    await db('select 1 from public.patients where organization_id = $1', [ORG_PT]),
  ).toHaveLength(1)
})

test('"Usar os dados do responsável" preenche a faturação, que ainda pode ser editada', async ({
  page,
}) => {
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164, tax_id, birth_date, email)
     values ($1, 'Sandra Lima', '+351912345670', '123456789', '1985-04-02', 'sandra@exemplo.pt')`,
    [ORG_PT],
  )
  const form = await openChild(page, 'Tiago Lima', '913 111 222')
  const useButton = form.getByRole('button', { name: m.form.useResponsibleBilling })
  // Sem responsável, não há atalho.
  await expect(useButton).toHaveCount(0)

  // Data da faturação pela metade: o envio para e avisa.
  const billingBirth = form.locator('input[name="billing_birth_date"]')
  await billingBirth.focus()
  await page.keyboard.type('10')
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(form.getByText(m.errors.incompleteDate)).toBeVisible()

  // Estava em pessoa coletiva: o atalho volta para pessoa singular.
  await form.getByRole('button', { name: m.form.fields.billingCompany }).click()
  await form.getByLabel(m.form.fields.responsible).fill('Sandra')
  await form
    .getByRole('list', { name: m.picker.results })
    .getByRole('button', { name: /Sandra Lima/ })
    .click()
  await form.getByLabel(m.form.fields.relationship).selectOption({ label: m.relationships.parent })
  await useButton.click()

  await expect(form.locator('input[name="billing_name"]')).toHaveValue('Sandra Lima')
  await expect(form.locator('input[name="billing_tax_id"]')).toHaveValue('123456789')
  await expect(billingBirth).toBeVisible()
  await expect(billingBirth).toHaveValue('1985-04-02')
  await expect(form.locator('input[name="billing_phone"]')).toHaveValue('+351912345670')
  await expect(form.locator('input[name="billing_email"]')).toHaveValue('sandra@exemplo.pt')
  // A data trocada pelo atalho tira o aviso de "pela metade".
  await expect(form.getByText(m.errors.incompleteDate)).toHaveCount(0)

  // É só um atalho: dá para editar antes de registar.
  await form.locator('input[name="billing_email"]').fill('pagamentos@exemplo.pt')
  await page.getByRole('button', { name: m.form.submit }).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  expect(
    await db(
      `select billing_kind, billing_name, billing_tax_id,
              to_char(billing_birth_date, 'YYYY-MM-DD') as billing_birth,
              billing_phone_e164, billing_email
         from public.patients where organization_id = $1 and full_name = 'Tiago Lima'`,
      [ORG_PT],
    ),
  ).toEqual([
    {
      billing_kind: 'person',
      billing_name: 'Sandra Lima',
      billing_tax_id: '123456789',
      billing_birth: '1985-04-02',
      billing_phone_e164: '+351912345670',
      billing_email: 'pagamentos@exemplo.pt',
    },
  ])
})
