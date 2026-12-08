// Tarefa 1.32 PR 2 (permissões cobradas no banco), item I, contra o Supabase LOCAL com o seed (ver
// login.spec.ts): no Agendar o preço do atendimento avulso vem da tabela e aparece só para
// leitura. Quem não tem "Alterar o preço do atendimento" (agenda.price_override) não vê "Alterar
// preço"; o Administrador vê, muda o valor e só grava com a justificativa. O banco guarda o preço,
// a justificativa e quem mudou; o painel do atendimento mostra quem mudou e o motivo. Clínica
// própria; dados por SQL. Data fixa: segunda-feira, 17/05/2027.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
// Servidor de desenvolvimento frio compila cada tela na primeira visita.
test.setTimeout(120_000)

const DEV_PASSWORD = 'senha-dev-local-123'
const s = ptPT.agenda.schedule
const DAY = '2027-05-17'
const ORG = '1a32a000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1a32a000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-preco-atendimento',
  orgName: 'Clínica E2E Preço do atendimento',
  email: 'preco-admin.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'admin' as const,
  fullName: 'Gestora Preço',
}
const RECEPTION_ROLE = 'Recepção sem preço'
const RECEPTION = {
  userId: '1a32a000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'preco-recepcao.e2e@teste.local',
  password: DEV_PASSWORD,
  role: RECEPTION_ROLE,
  fullName: 'Rita Recepção',
}
const PAULO = {
  userId: '1a32a000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'preco-paulo.e2e@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo Preço',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '1a32a000-0000-4000-8000-0000000000e1'
const PATIENT = '1a32a000-0000-4000-8000-0000000000f1'
const NOTE = 'Paciente da casa, acordo com a clínica'
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A linha "Preço alterado por…" do painel, montada a partir do texto da chave. */
function priceChangedPattern(name: string, note: string) {
  const parts: Record<string, string> = {
    name: escape(name),
    date: String.raw`\d{2}/\d{2}`,
    time: String.raw`\d{2}:\d{2}`,
    note: escape(note),
  }
  const body = ptPT.agenda.panel.priceChanged
    .split(/(\{\w+\})/)
    .map((piece) => {
      const slot = /^\{(\w+)\}$/.exec(piece)
      return slot ? parts[slot[1]] : escape(piece)
    })
    .join('')
  return new RegExp(`^${body}$`)
}

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[RECEPTION.userId, PAULO.userId]])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  // Perfil personalizado: abre a agenda, agenda e vê valores (patients.finance_view, sem alcance),
  // sem agenda.price_override.
  await db(
    `with r as (insert into public.roles (organization_id, name) values ($1, $2) returning id)
     insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select r.id, $1, k, case when k = 'patients.finance_view' then null else 'team' end
       from r, unnest(array['agenda.view', 'agenda.create', 'patients.view',
                            'patients.finance_view']) k`,
    [ORG, RECEPTION_ROLE],
  )
  await addTempPerson(RECEPTION)
  await addTempPerson(PAULO)
  // Serviço avulso com preço de tabela de 40,00 €.
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Osteopatia Preço', 60, true, false, 4000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Joana Preço Teste', '+351912321001')`,
    [PATIENT, ORG],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
}

const panel = (page: Page) => page.getByTestId('side-panel')
const priceLabel = s.charge.price.replace('{symbol}', '€')

/** Abre o Agendar com o paciente, o serviço e o avulso escolhidos. */
async function openSchedule(page: Page) {
  await page.goto(`/agenda?v=day&d=${DAY}`)
  await page.getByRole('button', { name: s.button, exact: true }).click()
  const p = panel(page)
  await expect(p).toBeVisible()
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Joana')
  await p.getByRole('button', { name: /Joana Preço Teste/ }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Osteopatia Preço' })
  await p.getByRole('radio', { name: s.charge.single }).click()
  return p
}

const appointments = () =>
  db<{
    price_cents: string
    price_note: string | null
    price_changed_by: string | null
    changed_at: boolean
  }>(
    `select price_cents, price_note, price_changed_by, price_changed_at is not null as changed_at
       from public.appointments where organization_id = $1`,
    [ORG],
  )

test('sem "Alterar o preço do atendimento": o preço de tabela só para leitura, sem "Alterar preço"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, RECEPTION.email)
  const p = await openSchedule(page)
  // Vê valores: o bloco do preço aparece, com o de tabela, e sem o botão.
  const block = p.getByTestId('schedule-price')
  await expect(block.getByTestId('schedule-price-value')).toHaveText('40,00 €', {
    timeout: 20_000,
  })
  await expect(block.getByRole('button', { name: s.charge.changePrice, exact: true })).toHaveCount(
    0,
  )
  await expect(p.getByRole('button', { name: s.charge.changePrice, exact: true })).toHaveCount(0)
  // Nenhum campo de valor nem de justificativa.
  await expect(p.getByRole('textbox', { name: priceLabel, exact: true })).toHaveCount(0)
  await expect(p.locator('textarea[name="price_note"]')).toHaveCount(0)
})

test('Administrador altera o preço: sem justificativa não grava; com ela grava e o painel mostra quem mudou', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  const p = await openSchedule(page)
  await p.getByLabel(s.when.professional, { exact: true }).selectOption({ label: PAULO.fullName })
  await p.getByLabel(s.when.date, { exact: true }).fill(DAY)
  await p.getByLabel(s.when.start, { exact: true }).fill('10:00')
  await expect(p.getByTestId('schedule-price-value')).toHaveText('40,00 €', { timeout: 20_000 })

  await p.getByRole('button', { name: s.charge.changePrice, exact: true }).click()
  const price = p.getByRole('textbox', { name: priceLabel, exact: true })
  await expect(price).toHaveValue('40,00')
  await price.fill('35,00')

  // Sem justificativa: a mensagem aparece e nada é gravado.
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(p.getByText(s.errors.priceNoteRequired).first()).toBeVisible({ timeout: 20_000 })
  expect(await appointments()).toEqual([])

  await p.getByLabel(s.charge.priceNote, { exact: true }).fill(NOTE)
  await p.getByRole('button', { name: s.submit, exact: true }).click()
  await expect(panel(page)).toBeHidden({ timeout: 20_000 })
  expect(await appointments()).toEqual([
    { price_cents: '3500', price_note: NOTE, price_changed_by: ADMIN.userId, changed_at: true },
  ])

  // O painel do atendimento mostra quem mudou e a justificativa.
  const side = panel(page)
  await expect(async () => {
    if ((await side.count()) === 0) {
      await page
        .getByTestId('appointment-card')
        .filter({ hasText: 'Joana' })
        .getByRole('button')
        .click({ timeout: 2000 })
    }
    await expect(side).toBeVisible({ timeout: 2000 })
  }).toPass()
  const changed = page.getByTestId('appointment-price-changed')
  await expect(changed).toContainText(ADMIN.fullName, { timeout: 20_000 })
  await expect(changed).toContainText(NOTE)
  // O formato da linha: "Preço alterado por {name} em {date} às {time}: {note}" (dia e hora
  // por padrão, sem depender do relógio).
  await expect(changed).toHaveText(priceChangedPattern(ADMIN.fullName, NOTE))
})
