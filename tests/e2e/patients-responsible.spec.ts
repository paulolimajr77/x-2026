// Responsável que ainda não é paciente (cadastrado na hora) e atalho "Usar os dados do
// responsável" na faturação (tarefa 1.10-fix), contra o Supabase LOCAL com o seed.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { createTempMember, removeTempMember } from './helpers/temp-member'

// Clínica própria (PT) e só deste arquivo: os outros testes de pacientes apagam e contam os
// pacientes da clínica PT do seed e rodam em paralelo com este.
test.describe.configure({ mode: 'serial' })

const m = ptPT.patients
const TEMP = {
  userId: '1a100000-0000-4000-8000-000000000001',
  orgId: '1a100000-0000-4000-8000-00000000000a',
  slug: 'e2e-responsavel',
  orgName: 'Clínica E2E Responsável',
  email: 'responsavel.e2e@teste.local',
  password: 'senha-dev-local-123',
  role: 'admin',
}
const ORG = TEMP.orgId

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(TEMP.email)
  await page.locator('input[type="password"]').fill(TEMP.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(TEMP.orgName)
}

test.beforeAll(() => createTempMember(TEMP))
test.beforeEach(() => db('delete from public.patients where organization_id = $1', [ORG]))
// Apagar a clínica leva os pacientes junto.
test.afterAll(() => removeTempMember(TEMP))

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
  expect(await db('select 1 from public.patients where organization_id = $1', [ORG])).toHaveLength(
    0,
  )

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
    [ORG],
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
    [ORG],
  )
  const form = await openChild(page, 'Tiago Lima', '913 111 222')
  // Pesquisa por outro nome: a pessoa só descobre que já existe pelo telemóvel.
  await form.getByLabel(m.form.fields.responsible).fill('Sandra Costa')
  await form
    .getByRole('button', { name: m.picker.create.replace('{name}', 'Sandra Costa') })
    .click()
  const mini = form.getByTestId('new-responsible')
  // Com o mini-cadastro aberto a busca fica parada (mudá-la apagaria o que se digitou).
  await expect(form.getByLabel(m.form.fields.responsible)).not.toBeEditable()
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
  expect(await db('select 1 from public.patients where organization_id = $1', [ORG])).toHaveLength(
    1,
  )
})

test('telemóvel de um dependente: oferece o titular dele', async ({ page }) => {
  await db(
    `with maria as (
       insert into public.patients (organization_id, full_name, phone_e164)
       values ($1, 'Maria Silva', '+351912345678') returning id)
     insert into public.patients
       (organization_id, full_name, phone_e164, responsible_patient_id, responsible_relationship)
     select $1, 'João Silva', '+351913000303', id, 'parent' from maria`,
    [ORG],
  )
  const form = await openChild(page, 'Ana Silva', '913 111 222')
  await form.getByLabel(m.form.fields.responsible).fill('Joana Silva')
  await form.getByRole('button', { name: m.picker.create.replace('{name}', 'Joana Silva') }).click()
  const mini = form.getByTestId('new-responsible')
  await mini.getByLabel(m.newResponsible.phone).fill('913 000 303')
  await mini.getByRole('button', { name: m.newResponsible.save }).click()
  await expect(mini.getByRole('button', { name: /^Escolher / })).toHaveCount(1)
  await mini
    .getByRole('button', { name: m.newResponsible.choose.replace('{name}', 'Maria Silva') })
    .click()
  await expect(
    form.getByRole('button', { name: m.picker.remove.replace('{name}', 'Maria Silva') }),
  ).toBeVisible()
})

test('"Usar os dados do responsável" preenche a faturação, que ainda pode ser editada', async ({
  page,
}) => {
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164, tax_id, birth_date, email)
     values ($1, 'Sandra Lima', '+351912345670', '123456789', '1985-04-02', 'sandra@exemplo.pt')`,
    [ORG],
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
      [ORG],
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
