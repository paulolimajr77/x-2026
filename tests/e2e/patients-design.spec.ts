// Tarefa 1.37 contra o Supabase LOCAL (ver login.spec.ts): lista e ficha de pacientes seguem o
// desenho aprovado, no computador (1440 px) e no celular (440 px). Clínica e pessoas próprias,
// apagadas no fim. Selos: Inativo > Vencido > Retorno > Ativo; "Vencido" só com
// patients.finance_view (a Recepção deste arquivo lê os mesmos pacientes e não tem a permissão).
import { expect, test, type Locator, type Page } from '@playwright/test'
import { createTranslator } from 'next-intl'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const PASSWORD = 'senha-dev-local-123'
const m = ptPT.patients
const r = ptPT.patients.record
const t = createTranslator({ locale: 'pt-PT', messages: ptPT, namespace: 'patients' })
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 440, height: 956 }
const ORG = '1d370000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '1d370000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-pacientes-desenho',
  orgName: 'Clínica E2E Desenho de Pacientes',
  email: 'desenho-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Paula Desenho',
}
const PROF = {
  userId: '1d370000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'desenho-prof.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dra. Joana',
  collaboratorType: 'health_professional' as const,
}
const RECEPTION = {
  userId: '1d370000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'desenho-recepcao.e2e@teste.local',
  password: PASSWORD,
  role: 'Recepção',
  fullName: 'Rita Recepção',
}
const ROLE = '1d370000-0000-4000-8000-0000000000c2'
const CHANNEL = '1d370000-0000-4000-8000-0000000000c1'
const INSURANCE = '1d370000-0000-4000-8000-0000000000c3'
const SERVICE = '1d370000-0000-4000-8000-0000000000e1'
const SALE = '1d370000-0000-4000-8000-0000000000d1'
const MARINA = '1d370000-0000-4000-8000-0000000000f1'
const PEDRO = '1d370000-0000-4000-8000-0000000000f2'
const CARLOS = '1d370000-0000-4000-8000-0000000000f3'
const SOFIA = '1d370000-0000-4000-8000-0000000000f4'
const JOAO = '1d370000-0000-4000-8000-0000000000f5'
const EMAIL = 'marina.desenho@exemplo.pt'

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any ($1::uuid[])', [[PROF.userId, RECEPTION.userId]])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  await addTempPerson(PROF)
  await db(`insert into public.roles (id, organization_id, name) values ($1, $2, 'Recepção')`, [
    ROLE,
    ORG,
  ])
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
       ($1, $2, 'patients.view', 'team'),
       ($1, $2, 'patients.appointments_view', null)`,
    [ROLE, ORG],
  )
  await addTempPerson(RECEPTION)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Psicoterapia Desenho', 60, true, true, 5000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.lead_channels (id, organization_id, name) values ($1, $2, 'Panfleto Desenho')`,
    [CHANNEL, ORG],
  )
  await db(
    `insert into public.insurances (id, organization_id, name) values ($1, $2, 'Seguro Desenho')`,
    [INSURANCE, ORG],
  )
  // Marina (pacote e marcação em 7 dias), Pedro (dependente dela, marcação só em 45 dias), Carlos
  // (retorno), Sofia (retorno E cobrança vencida, com NIF) e João (inativo, também vencido).
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, email, birth_date,
       origin_channel_id, insurance_id)
     values ($1, $2, 'Marina Desenho', '+351912370001', $3, '1992-05-03', $4, $5)`,
    [MARINA, ORG, EMAIL, CHANNEL, INSURANCE],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, responsible_patient_id,
       responsible_relationship)
     values ($1, $2, 'Pedro Desenho', $3, 'parent')`,
    [PEDRO, ORG, MARINA],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164, tax_id, status) values
       ($2, $1, 'Carlos Desenho', '+351912370003', null, 'active'),
       ($3, $1, 'Sofia Desenho', '+351912370004', '123456789', 'active'),
       ($4, $1, 'João Desenho', '+351912370005', null, 'inactive')`,
    [ORG, CARLOS, SOFIA, JOAO],
  )
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 10, 50000, 0, 50000, 5000, 'upfront', gen_random_uuid(), $5)`,
    [SALE, ORG, MARINA, SERVICE, await addPack(ORG, SERVICE, 10, 50000)],
  )
  // A avulsa de Marina é futura: cobrança por vencer, para ela não virar "Vencido".
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, price_cents, status, sale_id)
     values
       ($1, $2, $7, $8, now() - interval '6 days', 60, 'package', null, 'done', $9),
       ($1, $2, $7, $8, now() + interval '7 days', 60, 'package', null, 'scheduled', $9),
       ($1, $2, $7, $8, now() + interval '40 days', 60, 'single', 5000, 'scheduled', null),
       ($1, $3, $7, $8, now() + interval '45 days', 60, 'courtesy', null, 'scheduled', null),
       ($1, $4, $7, $8, now() - interval '74 days', 60, 'courtesy', null, 'done', null),
       ($1, $5, $7, $8, now() - interval '75 days', 60, 'courtesy', null, 'done', null),
       ($1, $6, $7, $8, now() - interval '150 days', 60, 'courtesy', null, 'done', null)`,
      [ORG, MARINA, PEDRO, CARLOS, SOFIA, JOAO, SERVICE, PROF.userId, SALE],
    ),
  )
  await db(
    `insert into public.finance_entries (organization_id, kind, description, amount_cents,
       due_date, status, patient_id, category_id)
     select $1, 'income', 'Parcela antiga', 13000, date '2020-01-10', 'pending', p,
            (select id from public.finance_categories
              where organization_id = $1 and kind = 'income' and default_key = 'sales')
       from unnest($2::uuid[]) as p`,
    [ORG, [SOFIA, JOAO]],
  )
})
test.afterAll(cleanup)

/** Entra no tamanho de computador (a casca do celular esconde o nome da clínica) e redimensiona. */
async function login(page: Page, email: string, viewport = DESKTOP) {
  await page.setViewportSize(DESKTOP)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
  await page.setViewportSize(viewport)
}

const rowOf = (page: Page, testId: 'patient-row' | 'patient-card', name: string) =>
  page
    .getByTestId(testId)
    // O item do Pedro também cita a Marina ("dependente de").
    .filter({ hasText: name, hasNotText: name === 'Marina Desenho' ? 'Pedro Desenho' : undefined })

const noSidewaysScroll = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0)

const boxes = (locator: Locator) =>
  locator.evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect()
      return { y: Math.round(box.y), width: box.width, height: box.height }
    }),
  )

const indicators = (page: Page) =>
  page.locator(
    ['active', 'needReturn', 'upcoming', 'newThisMonth']
      .map((key) => `[data-testid="patient-indicator-${key}"]`)
      .join(', '),
  )

const actions = (page: Page) => page.locator('[data-testid^="record-action-"]')

const actionIds = (page: Page) =>
  actions(page).evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')))

/** Cada opção do "…" tem o nome e, além dele, a explicação. */
async function expectNameAndHint(item: Locator, name: string) {
  await expect(item).toContainText(name)
  expect((await item.innerText()).trim().length).toBeGreaterThan(name.length + 10)
}

const moreOfRecord = (page: Page) => page.getByRole('button', { name: r.more, exact: true })

test('lista no computador: colunas do desenho, sem "…" por linha e um selo por paciente', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/pacientes')

  const table = page.getByRole('table', { name: m.table.label })
  await expect(table.getByRole('columnheader')).toHaveText([
    m.table.patient,
    m.table.status,
    m.table.plan,
    'Atendimentos',
    m.table.lastVisit,
    'WhatsApp',
  ])
  await expect(page.getByTestId('patient-row')).toHaveCount(4)
  await expect(page.getByTestId('patient-card').first()).toBeHidden()
  await expect(page.getByTestId('patient-menu')).toHaveCount(0)
  await expect(page.getByTestId('patient-row').getByRole('button')).toHaveCount(0)

  const marina = rowOf(page, 'patient-row', 'Marina Desenho')
  await expect(marina).toContainText(`912 370 001 · ${EMAIL}`)
  await expect(marina.getByRole('link', { name: 'Marina Desenho', exact: true })).toHaveAttribute(
    'href',
    `/pacientes/${MARINA}`,
  )
  await expect(marina.getByRole('cell').nth(2)).toContainText('Psicoterapia Desenho')
  await expect(
    marina.getByRole('cell').nth(3).getByRole('progressbar', { name: '9 restantes de 10' }),
  ).toBeVisible()
  await expect(marina.getByTestId('patient-whatsapp')).toHaveAttribute(
    'href',
    'https://wa.me/351912370001',
  )
  await expect(marina.getByTestId('patient-responsible')).toHaveCount(0)
  // Em minúscula, no meio da linha de contato.
  await expect(
    rowOf(page, 'patient-row', 'Pedro Desenho').getByTestId('patient-responsible'),
  ).toHaveText(m.table.dependentOf.replace('{name}', 'Marina Desenho'))
  await expect(page.getByTestId('patients-count')).toHaveText(t('count', { shown: 4, total: 4 }))
  // Coluna "Pacote ou plano": serviço e tamanho do pacote.
  await expect(marina.getByRole('cell').nth(2)).toContainText(/Psicoterapia Desenho · pacote de 10/)

  const badge = (name: string) => rowOf(page, 'patient-row', name).getByTestId('patient-badge')
  await expect(badge('Marina Desenho')).toHaveText(m.status.active)
  await expect(badge('Carlos Desenho')).toHaveText('Retorno')
  // Vencido passa à frente de Retorno.
  await expect(badge('Sofia Desenho')).toHaveText('Vencido')

  // Inativo passa à frente de Vencido.
  await page.goto('/pacientes?filtro=inactive')
  await expect(badge('João Desenho')).toHaveText(m.status.inactive)
  await expect(page.getByTestId('patients-count')).toHaveText(t('count', { shown: 1, total: 1 }))
})

test('quadros com a linha de apoio, pílulas e o "…" do topo com importar', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/pacientes')

  const card = (key: string) => page.getByTestId(`patient-indicator-${key}`)
  await expect(card('active').getByText('4', { exact: true })).toBeVisible()
  await expect(card('active')).toContainText('de 5 registados')
  await expect(card('needReturn').getByText('2', { exact: true })).toBeVisible()
  await expect(card('needReturn')).toContainText('sem vir há 60 dias')
  // Só a marcação de hoje a 30 dias conta: a do Pedro (45 dias) fica de fora.
  await expect(card('upcoming').getByText('1', { exact: true })).toBeVisible()
  await expect(card('upcoming')).toContainText('Com marcação')
  await expect(card('upcoming')).toContainText('próximos 30 dias')
  const month = new Intl.DateTimeFormat('pt-PT', {
    month: 'long',
    timeZone: 'Europe/Lisbon',
  }).format(new Date())
  await expect(card('newThisMonth').getByText('5', { exact: true })).toBeVisible()
  await expect(card('newThisMonth')).toContainText(`desde 1 de ${month}`)
  await expect(page.getByTestId('patient-indicator-withAppointments')).toHaveCount(0)

  const filters = page.getByRole('search')
  for (const name of [
    m.filters.active,
    m.filters.inactive,
    'Com atendimentos',
    'Sem atendimentos',
  ]) {
    await expect(filters.getByRole('link', { name, exact: true })).toBeVisible()
  }

  // Os quatro quadros na mesma linha.
  const tops = (await boxes(indicators(page))).map((box) => box.y)
  expect(tops).toHaveLength(4)
  expect(new Set(tops).size).toBe(1)

  await card('upcoming').click()
  await expect(page).toHaveURL(/filtro=upcoming/)
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('Marina Desenho')

  await page.goto('/pacientes')
  await page.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await expect(
    page.getByRole('menuitem').filter({ hasText: m.headerMenu.needReturn }),
  ).toBeVisible()
  await page.getByRole('menuitem').filter({ hasText: 'Importar pacientes' }).click()
  await expect(page).toHaveURL(/\/configuracoes\/importar/, { timeout: 30_000 })
})

test('a busca não tem botão: procura ao parar de digitar e com Enter', async ({ page }) => {
  await login(page, ADMIN.email)
  await page.goto('/pacientes')
  const search = page.getByRole('searchbox', { name: m.search.label })
  await expect(
    page.getByRole('search').getByRole('button', { name: 'Pesquisar', exact: true }),
  ).toHaveCount(0)

  // Sem Enter. Repete enquanto a página ainda não respondia ao teclado.
  await expect(async () => {
    await search.fill('')
    await search.pressSequentially('Carlos', { delay: 20 })
    await expect(page).toHaveURL(/[?&]q=Carlos/, { timeout: 3000 })
  }).toPass()
  await expect(page.getByTestId('patient-row')).toHaveCount(1)

  await search.fill('Sofia')
  await search.press('Enter')
  await expect(page).toHaveURL(/[?&]q=Sofia/)
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('Sofia Desenho')
})

test('clicar num paciente logo depois de digitar abre a ficha, não volta à busca', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/pacientes')
  await expect(page.getByTestId('patient-row')).toHaveCount(4)
  await page.getByRole('searchbox', { name: m.search.label }).pressSequentially('Car')
  await page.getByRole('link', { name: 'Carlos Desenho', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/pacientes/${CARLOS}`), { timeout: 30_000 })
  // A busca adiada (300 ms) não pode disparar depois.
  await page.waitForTimeout(1000)
  await expect(page).toHaveURL(new RegExp(`/pacientes/${CARLOS}`))
})

test('quem só vê a própria agenda lê só "Pacote", sem "N de M"', async ({ page }) => {
  await login(page, PROF.email)
  await page.goto(`/pacientes/${MARINA}`)
  await expect(page.getByText(r.partial)).toBeVisible()
  const service = page.getByTestId('record-row').filter({ hasText: 'Pacote' }).first()
  // Por texto, não por posição: a ficha ganhou a coluna da caixa de seleção (1.42, só em quem pode desmarcar).
  await expect(service.getByRole('cell').filter({ hasText: 'Pacote' })).toHaveCount(1)
  await expect(page.getByTestId('record-row').filter({ hasText: /de 10/ })).toHaveCount(0)
})

test('Recepção sem financeiro não vê "Vencido", nem pacote, nem importar', async ({ page }) => {
  await login(page, RECEPTION.email)
  await page.goto('/pacientes')
  await expect(page.getByTestId('patient-row')).toHaveCount(4)
  await expect(
    page.getByRole('table', { name: m.table.label }).getByRole('columnheader'),
  ).toHaveText([m.table.patient, m.table.status, m.table.lastVisit, 'WhatsApp'])
  await expect(rowOf(page, 'patient-row', 'Sofia Desenho').getByTestId('patient-badge')).toHaveText(
    'Retorno',
  )
  await expect(page.getByText('Vencido', { exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await expect(
    page.getByRole('menuitem').filter({ hasText: m.headerMenu.needReturn }),
  ).toBeVisible()
  await expect(page.getByRole('menuitem').filter({ hasText: 'Importar pacientes' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.setViewportSize(PHONE)
  await expect(
    rowOf(page, 'patient-card', 'Sofia Desenho').getByTestId('patient-badge'),
  ).toHaveText('Retorno')
  await expect(page.getByText('Vencido', { exact: true })).toHaveCount(0)
})

test('lista no celular: um cartão por paciente que abre a ficha, com o WhatsApp à parte', async ({
  page,
  context,
}) => {
  await context.route('https://wa.me/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }),
  )
  await login(page, ADMIN.email, PHONE)
  await page.goto('/pacientes')

  await expect(page.getByTestId('patient-card')).toHaveCount(4)
  await expect(page.getByTestId('patient-row').first()).toBeHidden()
  await expect(page.getByTestId('patient-menu')).toHaveCount(0)
  await expect(page.getByTestId('patient-card').getByRole('button')).toHaveCount(0)
  await expect(
    rowOf(page, 'patient-card', 'Sofia Desenho').getByTestId('patient-badge'),
  ).toHaveText('Vencido')
  await noSidewaysScroll(page)

  // Quadros dois a dois.
  const tops = (await boxes(indicators(page))).map((box) => box.y)
  expect(tops[0]).toBe(tops[1])
  expect(tops[2]).toBe(tops[3])
  expect(tops[2]).toBeGreaterThan(tops[0])

  await expect(
    rowOf(page, 'patient-card', 'Pedro Desenho').getByTestId('patient-responsible'),
  ).toHaveText(m.table.dependentOf.replace('{name}', 'Marina Desenho'))

  const marina = rowOf(page, 'patient-card', 'Marina Desenho')
  await expect(marina.getByTestId('patient-badge')).toHaveText(m.status.active)
  await expect(marina).toContainText('Psicoterapia Desenho · pacote de 10')
  const whatsapp = marina.getByTestId('patient-whatsapp')
  await expect(whatsapp).toHaveAttribute('href', 'https://wa.me/351912370001')
  const [target] = await boxes(whatsapp)
  expect(target.width).toBeGreaterThanOrEqual(43.5)
  expect(target.height).toBeGreaterThanOrEqual(43.5)
  const [chat] = await Promise.all([context.waitForEvent('page'), whatsapp.click()])
  await chat.close()
  await expect(page).toHaveURL(/\/pacientes$/)

  // Toque no pé do cartão, longe do nome.
  const size = await marina.evaluate((card) => ({
    width: card.clientWidth,
    height: card.clientHeight,
  }))
  await marina.click({ position: { x: size.width / 2, y: size.height - 8 } })
  await expect(page).toHaveURL(new RegExp(`/pacientes/${MARINA}`), { timeout: 30_000 })
})

test('ficha no computador: voltar, cabeçalho, dados e quatro quadros na mesma linha', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto(`/pacientes/${MARINA}`)

  const header = page.getByTestId('record-header')
  await expect(header.getByRole('heading', { name: 'Marina Desenho' })).toBeVisible()
  await expect(header.getByText(r.active, { exact: true })).toBeVisible()
  await expect(header).toContainText('Paciente desde')
  await expect(header.getByRole('button', { name: 'Marcar', exact: true })).toBeVisible()
  await expect(header.getByRole('link', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'href',
    'https://wa.me/351912370001',
  )
  await expect(
    header.getByRole('button', { name: m.intake.requestData, exact: true }),
  ).toBeVisible()
  await expect(header.getByRole('button', { name: r.more, exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: m.newSale, exact: true })).toHaveCount(0)

  const facts = page.getByTestId('record-facts')
  await expect(facts).toContainText(r.phone)
  await expect(facts).toContainText('912 370 001')
  await expect(facts).toContainText(r.taxId)
  await expect(facts).toContainText('03/05/1992')
  await expect(facts).toContainText(/\d+ anos/)
  await expect(facts).toContainText('Panfleto Desenho')
  await expect(facts).toContainText('Seguro Desenho')
  await expect(facts).toContainText('Responsável por')
  await expect(facts.getByRole('link', { name: /Pedro Desenho/ })).toHaveAttribute(
    'href',
    `/pacientes/${PEDRO}`,
  )
  await expect(page.getByRole('main').getByText(EMAIL)).toHaveCount(0)

  const cards = page.getByTestId('record-cards').locator(':scope > *')
  await expect(cards).toHaveCount(4)
  expect(new Set((await boxes(cards)).map((box) => box.y)).size).toBe(1)

  await header.getByRole('button', { name: 'Marcar', exact: true }).click()
  await expect(page.getByTestId('side-panel').first()).toContainText('Marina Desenho')
  await page.goto(`/pacientes/${MARINA}`)
  await page.getByRole('button', { name: m.intake.requestData, exact: true }).click()
  await expect(page.getByTestId('request-data-panel')).toBeVisible()

  await page.goto(`/pacientes/${MARINA}`)
  await facts.getByText(/^\+?\s*Adicionar$/).click()
  await expect(page).toHaveURL(/editar=1/)
  await expect(page.getByTestId('patient-form')).toBeVisible()

  await page.goto(`/pacientes/${MARINA}`)
  const back = page.getByRole('main').getByRole('link', { name: /^(‹\s*)?Pacientes$/ })
  await expect(back).toHaveAttribute('href', '/pacientes')
  await back.click()
  await expect(page).toHaveURL(/\/pacientes$/)
})

test('"…" da ficha no computador: nome e explicação, e cada ação abre o que promete', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto(`/pacientes/${MARINA}`)

  await moreOfRecord(page).click()
  await expect(page.getByRole('menuitem')).toHaveCount(5)
  await expect(page.getByTestId('record-actions-sheet')).toHaveCount(0)
  expect(await actionIds(page)).toEqual([
    'record-action-sale',
    'record-action-referrals',
    'record-action-edit',
    'record-action-status',
    'record-action-archive',
  ])
  for (const [key, name] of [
    ['sale', m.newSale],
    ['referrals', m.intake.referrals],
    ['edit', r.edit],
    ['status', r.inactivate],
    ['archive', r.archive],
  ]) {
    await expectNameAndHint(page.getByTestId(`record-action-${key}`), name)
  }

  const pick = async (key: string) => {
    await page.goto(`/pacientes/${MARINA}`)
    await moreOfRecord(page).click()
    await page.getByTestId(`record-action-${key}`).click()
  }
  await pick('sale')
  await expect(page.getByTestId('side-panel').first()).toContainText('Marina Desenho')
  await pick('referrals')
  await expect(page.getByTestId('referrals-dialog')).toBeVisible()
  await pick('edit')
  await expect(page.getByTestId('patient-form')).toBeVisible()
  for (const [key, text] of [
    ['status', r.inactivateConfirm],
    // Com marcações em aberto, excluir avisa antes (janela de sempre).
    ['archive', r.cancelAndArchive],
  ]) {
    await pick(key)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(text)
    await dialog.getByRole('button', { name: r.cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
  expect(
    await db('select status, archived_at from public.patients where id = $1', [MARINA]),
  ).toEqual([{ status: 'active', archived_at: null }])
})

test('NIF existente continua mascarado e o dependente aponta para o responsável', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto(`/pacientes/${SOFIA}`)
  const facts = page.getByTestId('record-facts')
  await expect(facts.getByTestId('tax-id')).toHaveText('***456***')
  await expect(facts.getByRole('button', { name: r.reveal })).toBeVisible()
  await expect(facts.getByText(/^\+?\s*Adicionar$/)).toHaveCount(0)

  await page.goto(`/pacientes/${PEDRO}`)
  await expect(facts).toContainText('Dependente de')
  await expect(facts.getByRole('link', { name: /Marina Desenho/ })).toHaveAttribute(
    'href',
    `/pacientes/${MARINA}`,
  )
})

test('aba Atendimentos: contagem, "Novo atendimento", colunas na ordem e pacote N de M', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto(`/pacientes/${MARINA}`)
  const tabs = page.getByRole('navigation', { name: r.tabs })
  await expect(tabs.getByRole('link')).toHaveText([r.tab_appointments, r.tab_finance, r.tab_sales])
  await expect(page.getByTestId('tab-count')).toHaveText('3 atendimentos')

  await expect(
    page.getByRole('table', { name: r.tab_appointments }).getByRole('columnheader'),
  ).toHaveText([
    /^Selecionar/,
    /^Data e hora/,
    /^N\.?º$/,
    'Profissional',
    'Serviço',
    'Sala',
    'Estado',
  ])

  const rows = page.getByTestId('record-row')
  await expect(rows).toHaveCount(3)
  // Da mais nova para a mais antiga.
  // A 1.ª coluna é a da caixa de seleção (1.42): quem pode desmarcar a vê nas linhas futuras.
  await expect(rows.nth(0).getByRole('cell').nth(4)).toContainText('Avulso')
  await expect(rows.nth(1).getByRole('cell').nth(4)).toContainText('Pacote 2 de 10')
  await expect(rows.nth(2).getByRole('cell').nth(4)).toContainText('Pacote 1 de 10')
  await expect(rows.nth(0).getByRole('cell').nth(1)).toHaveText(/^\d{2}\/\d{2}.*\d{2}:\d{2}$/)

  await page.getByRole('button', { name: 'Novo atendimento', exact: true }).click()
  await expect(page.getByTestId('side-panel').first()).toContainText('Marina Desenho')
})

test('ficha da Recepção: sem Marcar, Pedir dados nem "+ Adicionar"; "…" só com indicados', async ({
  page,
}) => {
  await login(page, RECEPTION.email)
  await page.goto(`/pacientes/${MARINA}`)
  const header = page.getByTestId('record-header')
  await expect(header.getByRole('link', { name: 'WhatsApp', exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Marcar', exact: true })).toHaveCount(0)
  await expect(header.getByRole('button', { name: m.intake.requestData, exact: true })).toHaveCount(
    0,
  )
  await expect(page.getByTestId('record-facts').getByText(/^\+?\s*Adicionar$/)).toHaveCount(0)
  await moreOfRecord(page).click()
  await expect(page.getByTestId('record-action-referrals')).toBeVisible()
  expect(await actionIds(page)).toEqual(['record-action-referrals'])
})

test('ficha no celular: quadros em duas colunas, folha de baixo e cartões sem rolagem lateral', async ({
  page,
}) => {
  await login(page, ADMIN.email, PHONE)
  await page.goto(`/pacientes/${MARINA}`)
  await expect(page.getByTestId('record-header')).toBeVisible()
  await noSidewaysScroll(page)

  const cards = page.getByTestId('record-cards').locator(':scope > *')
  await expect(cards).toHaveCount(4)
  const tops = (await boxes(cards)).map((box) => box.y)
  expect(tops[0]).toBe(tops[1])
  expect(tops[2]).toBe(tops[3])
  expect(tops[2]).toBeGreaterThan(tops[0])

  // Cada atendimento é um cartão com a data e hora como título (sem o nome da coluna).
  const first = page.getByTestId('record-row').first()
  // O título é a célula da data (a caixa de seleção da 1.42 vem antes, em célula própria).
  const title = first
    .locator('td')
    .filter({ hasText: /^\d{2}\/\d{2}/ })
    .first()
  await expect(title).toHaveText(/^\d{2}\/\d{2}.*\d{2}:\d{2}$/)
  expect(await title.evaluate((el) => getComputedStyle(el, '::before').content)).not.toContain(
    'Data e hora',
  )
  const cells = await boxes(first.locator('td').filter({ hasNotText: /^$/ }))
  expect(cells[1].y).toBeGreaterThan(cells[0].y)

  await moreOfRecord(page).click()
  const sheet = page.getByTestId('record-actions-sheet')
  await expect(sheet).toBeVisible()
  await expect(page.getByRole('menu')).toHaveCount(0)
  // Folha presa ao pé da tela, de lado a lado (espera a animação acabar).
  await expect
    .poll(() =>
      sheet.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return Math.abs(window.innerHeight - box.bottom) <= 1 && box.width >= window.innerWidth - 1
      }),
    )
    .toBe(true)
  for (const [key, name] of [
    ['sale', m.newSale],
    ['referrals', m.intake.referrals],
    ['edit', r.edit],
    ['status', r.inactivate],
    ['archive', r.archive],
  ]) {
    const item = sheet.getByTestId(`record-action-${key}`)
    await expectNameAndHint(item, name)
    expect((await boxes(item))[0].height).toBeGreaterThanOrEqual(43.5)
  }
  await noSidewaysScroll(page)

  await sheet.getByTestId('record-action-status').click()
  const confirm = page.getByRole('dialog').filter({ hasText: r.inactivateConfirm })
  await expect(confirm).toBeVisible()
  await expect(sheet).toBeHidden()
  await confirm.getByRole('button', { name: r.cancel, exact: true }).click()
  await expect(confirm).toHaveCount(0)

  await page.goto(`/pacientes/${MARINA}?aba=finance`)
  await expect(page.getByTestId('record-header')).toBeVisible()
  await noSidewaysScroll(page)
  await page.goto(`/pacientes/${MARINA}?aba=sales`)
  await expect(page.getByTestId('record-header')).toBeVisible()
  await noSidewaysScroll(page)
})

// Os dois últimos cadastram paciente: ficam depois das contagens.
for (const [label, viewport, phone] of [
  ['computador', DESKTOP, '913 370 111'],
  ['celular', PHONE, '913 370 222'],
] as const) {
  test(`depois do cadastro, o aviso aparece no topo, sem rolar (${label})`, async ({ page }) => {
    await login(page, ADMIN.email, viewport)
    await page.goto('/pacientes')
    await page.getByRole('button', { name: m.new }).first().click()
    const form = page.getByTestId('patient-form')
    await form.getByLabel(m.form.fields.fullName).first().fill(`Novo Desenho ${label}`)
    await form.getByLabel(m.form.fields.phone, { exact: true }).first().fill(phone)
    await page.getByRole('button', { name: m.form.submit }).click()

    const created = page.getByTestId('patient-created')
    await expect(created).toHaveAttribute('role', 'status')
    await expect(created).toBeInViewport()
    // Entre o cabeçalho da página e os quadros.
    const [notice] = await boxes(created)
    const [heading] = await boxes(page.getByRole('heading', { name: m.title, exact: true }))
    const [firstCard] = await boxes(page.getByTestId('patient-indicator-active'))
    expect(notice.y).toBeGreaterThan(heading.y)
    expect(notice.y).toBeLessThan(firstCard.y)
    await noSidewaysScroll(page)

    await created.getByRole('button', { name: m.intake.requestNow }).click()
    await expect(page.getByTestId('request-data-panel')).toBeVisible()
  })
}
