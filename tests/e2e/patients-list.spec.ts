// Lista completa de pacientes (tarefa 1.9) contra o Supabase LOCAL (ver login.spec.ts).
// Clínica e pessoas próprias, apagadas no fim: pacientes com e sem atendimento, arquivado,
// inativo, dependente, pacote com saldo e um perfil sem patients.packages_view.
import { expect, test, type Page } from '@playwright/test'
import { createTranslator } from 'next-intl'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { db } from './helpers/db'
import { addPack } from './helpers/pack'
import { addTempPerson, createTempMember, removeTempMember, atAnyHour } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const m = ptPT.patients
const ORG = '19f90000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: '19f90000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-lista-pacientes',
  orgName: 'Clínica E2E Lista de Pacientes',
  email: 'lista-admin.e2e@teste.local',
  password: PASSWORD,
  role: 'admin' as const,
}
const PROF = {
  userId: '19f90000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'lista-prof.e2e@teste.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dra. Rita',
  collaboratorType: 'health_professional' as const,
}
const SERVICE = '19f90000-0000-4000-8000-0000000000e1'
const SALE = '19f90000-0000-4000-8000-0000000000d1'
const ANA = '19f90000-0000-4000-8000-0000000000f1'
const BETO = '19f90000-0000-4000-8000-0000000000f2'
const CARLA = '19f90000-0000-4000-8000-0000000000f3'
const DAVI = '19f90000-0000-4000-8000-0000000000f4'
const EVA = '19f90000-0000-4000-8000-0000000000f5'
const FABIO = '19f90000-0000-4000-8000-0000000000f6'
const GABI = '19f90000-0000-4000-8000-0000000000f7'

const t = createTranslator({ locale: 'pt-PT', messages: ptPT, namespace: 'patients' })
/** Rodapé: quantos aparecem na página e o total. */
const countText = (shown: number, total: number) => t('count', { shown, total })

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

test.beforeAll(async () => {
  await createTempMember(ADMIN)
  await addTempPerson(PROF)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents)
     values ($1, $2, 'Fisioterapia', 30, true, true, 15000)`,
    [SERVICE, ORG],
  )
  // Ana (sem nada), Beto (arquivado), Carla (visita há 61 dias), Davi (inativo), Eva (pacote com
  // 2 feitos), Fábio (marcação futura) e Gabi (dependente da Ana).
  await db(
    `insert into public.patients
       (id, organization_id, full_name, phone_e164, email, status, archived_at,
        responsible_patient_id, responsible_relationship)
     values
       ($1, $8, 'Ana Alves', '+351912196201', null, 'active', null, null, null),
       ($2, $8, 'Beto Bastos', '+351912196202', null, 'active', now(), null, null),
       ($3, $8, 'Carla Campos', '+351912196203', null, 'active', null, null, null),
       ($4, $8, 'Davi Dias', '+351912196204', null, 'inactive', null, null, null),
       ($5, $8, 'Eva Esteves', '+351912196205', null, 'active', null, null, null),
       ($6, $8, 'Fábio Faria', '+351912196206', 'fabio.faria@exemplo.pt', 'active', null, null, null),
       ($7, $8, 'Gabi Alves', '+351912196207', null, 'active', null, $1, 'parent')`,
    [ANA, BETO, CARLA, DAVI, EVA, FABIO, GABI, ORG],
  )
  await db(
    `insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
       full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, sold_on,
       client_request_id, service_pack_id)
     values ($1, $2, $3, $4, 'package', 5, 65000, 0, 65000, 13000, 'upfront',
       (now() at time zone 'Europe/Lisbon')::date, gen_random_uuid(), $5)`,
    [SALE, ORG, EVA, SERVICE, await addPack(ORG, SERVICE, 5, 65000)],
  )
  await atAnyHour(ORG, () =>
    db(
      `insert into public.appointments (organization_id, patient_id, service_id,
       professional_user_id, starts_at, duration_min, charge_kind, status, sale_id)
     values
       ($1, $2, $3, $4, now() - interval '61 days', 30, 'courtesy', 'done', null),
       ($1, $5, $3, $4, now() - interval '10 days', 30, 'package', 'done', $6),
       ($1, $5, $3, $4, now() - interval '3 days', 30, 'package', 'done', $6),
       ($1, $7, $3, $4, now() + interval '7 days', 30, 'courtesy', 'scheduled', null)`,
      [ORG, CARLA, SERVICE, PROF.userId, EVA, SALE, FABIO],
    ),
  )
})

test.afterAll(async () => {
  await db('delete from auth.users where id = $1', [PROF.userId])
  await removeTempMember(ADMIN)
})

test('admin vê os indicadores, os filtros e a tabela com pacote, visita e dependente', async ({
  page,
}) => {
  // Passa por várias telas na primeira vez que o servidor de desenvolvimento as compila.
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)
  await page.goto('/pacientes')

  await expect(page.getByRole('heading', { name: m.title, exact: true })).toBeVisible()
  await expect(page.getByTestId('patient-indicator-active')).toContainText('5')
  await expect(page.getByTestId('patient-indicator-needReturn')).toContainText('1')
  // Marcação agendada de hoje a 30 dias: só a do Fábio.
  await expect(page.getByTestId('patient-indicator-upcoming')).toContainText('1')
  await expect(page.getByTestId('patient-indicator-newThisMonth')).toContainText('6')

  // Padrão: ativos, sem arquivados e sem inativos.
  await expect(page.getByTestId('patient-row')).toHaveCount(5)
  await expect(page.getByTestId('patients-count')).toHaveText(countText(5, 5))
  await expect(page.getByText('Beto Bastos')).toHaveCount(0)
  await expect(page.getByText('Davi Dias')).toHaveCount(0)
  await expect(page.getByRole('link', { name: m.filters.active, exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )

  // Pacote: 5 sessões, 2 feitas, saldo 3.
  const eva = page.getByTestId('patient-row').filter({ hasText: 'Eva Esteves' })
  await expect(eva).toContainText('Fisioterapia')
  await expect(eva).toContainText('3 restantes de 5')
  await expect(eva.getByRole('progressbar', { name: '3 restantes de 5' })).toHaveAttribute(
    'aria-valuenow',
    '60',
  )

  // Última visita relativa, no fuso da clínica.
  const [{ days }] = await db<{ days: number }>(
    `select (now() at time zone 'Europe/Lisbon')::date
            - (starts_at at time zone 'Europe/Lisbon')::date as days
       from public.appointments where organization_id = $1 and patient_id = $2`,
    [ORG, CARLA],
  )
  const carla = page.getByTestId('patient-row').filter({ hasText: 'Carla Campos' })
  await expect(carla).toContainText(`há ${days} dias`)

  // Dependente mostra quem responde por ele; o titular, não.
  const gabi = page.getByTestId('patient-row').filter({ hasText: 'Gabi Alves' })
  await expect(gabi.getByTestId('patient-responsible')).toHaveText(
    m.table.dependentOf.replace('{name}', 'Ana Alves'),
  )
  // A linha da Gabi também cita a Ana ("dependente de").
  const ana = page.getByTestId('patient-row').filter({ hasText: 'Ana Alves', hasNotText: 'Gabi' })
  await expect(ana.getByTestId('patient-responsible')).toHaveCount(0)
  await expect(ana.getByTestId('patient-whatsapp')).toHaveAttribute(
    'href',
    'https://wa.me/351912196201',
  )

  // Cada filtro mostra o mesmo número do cartão.
  await page.getByTestId('patient-indicator-upcoming').click()
  await expect(page).toHaveURL(/filtro=upcoming/)
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('Fábio Faria')

  await page.getByRole('link', { name: m.filters.inactive, exact: true }).click()
  await expect(page).toHaveURL(/filtro=inactive/)
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patients-count')).toHaveText(countText(1, 1))

  await page.getByRole('link', { name: m.filters.withAppointments, exact: true }).click()
  await expect(page.getByTestId('patient-row')).toHaveCount(3)
  await expect(page.getByTestId('patients-count')).toHaveText(countText(3, 3))

  await page.getByRole('link', { name: m.filters.withoutAppointments, exact: true }).click()
  await expect(page.getByTestId('patient-row')).toHaveCount(3)

  // "Ver quem precisa de retorno" pelo menu do cabeçalho leva à tela da fila: só a Carla.
  await page.goto('/pacientes')
  await page.getByRole('button', { name: ptPT.shell.moreActions }).click()
  await page.getByRole('menuitem').filter({ hasText: m.headerMenu.needReturn }).click()
  await expect(page).toHaveURL(/\/pacientes\/retorno$/, { timeout: 20_000 })
  await expect(page.getByTestId('return-row')).toHaveCount(1)
  await expect(page.getByTestId('return-row')).toContainText('Carla Campos')

  // Os cartões de filtro levam ao filtro; o do retorno leva à tela da fila. O número é do filtro
  // inteiro, então o link não leva a busca.
  await page.goto('/pacientes')
  await page.getByTestId('patient-indicator-newThisMonth').click()
  await expect(page.getByTestId('patient-row')).toHaveCount(6)
  await page.goto('/pacientes?q=Eva')
  await expect(page.getByTestId('patient-indicator-needReturn')).toHaveAttribute(
    'href',
    '/pacientes/retorno',
  )
})

test('busca por nome, telefone e e-mail; arquivado não aparece e curinga não vale', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  const search = page.getByRole('searchbox', { name: m.search.label })

  await page.goto('/pacientes')
  await search.fill('carla')
  await search.press('Enter')
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('Carla Campos')

  // Telefone vale só pelos dígitos.
  await page.goto('/pacientes?q=912196205')
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('Eva Esteves')

  await page.goto('/pacientes?q=fabio.faria%40exemplo.pt')
  await expect(page.getByTestId('patient-row')).toHaveCount(1)
  await expect(page.getByTestId('patient-row')).toContainText('Fábio Faria')

  // "%" é texto, não curinga.
  await page.goto('/pacientes?q=%25')
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.noResults)

  // Arquivado não é encontrado.
  await page.goto('/pacientes?q=Beto')
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.noResults)

  // A busca preserva o filtro escolhido.
  await page.goto('/pacientes?filtro=inactive')
  await search.fill('Ana')
  await search.press('Enter')
  await expect(page).toHaveURL(/filtro=inactive/)
  await expect(page).toHaveURL(/q=Ana/)
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.noResults)
})

test('sem patients.packages_view a coluna de pacote não aparece', async ({ page }) => {
  await db(
    `update public.role_permissions rp set scope = 'team'
       from public.roles r
      where r.id = rp.role_id and r.organization_id = $1 and r.name = 'Profissional'
        and rp.permission_key = 'patients.view'`,
    [ORG],
  )
  await db(
    `delete from public.role_permissions rp
      using public.roles r
      where r.id = rp.role_id and r.organization_id = $1 and r.name = 'Profissional'
        and rp.permission_key = 'patients.packages_view'`,
    [ORG],
  )

  await login(page, PROF.email)
  await page.goto('/pacientes')
  await expect(page.getByTestId('patient-row')).toHaveCount(5)
  await expect(page.getByRole('columnheader', { name: m.table.plan })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: 'Atendimentos' })).toHaveCount(0)
  await expect(page.getByText('Fisioterapia')).toHaveCount(0)
  await expect(page.getByText('3 restantes de 5')).toHaveCount(0)
  // O resto da lista continua: visita e indicadores.
  await expect(page.getByTestId('patient-row').filter({ hasText: 'Carla Campos' })).toContainText(
    'há ',
  )
  await expect(page.getByTestId('patient-indicator-active')).toContainText('5')
})

test('o filtro ligado aparece na tela, também quando a busca não acha ninguém', async ({
  page,
}) => {
  await login(page, ADMIN.email)
  await page.goto('/pacientes?filtro=new_this_month&q=zzzz')
  const chip = page.getByRole('search').getByRole('link', { name: m.indicators.newThisMonth })
  await expect(chip).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('patient-indicator-newThisMonth')).toHaveAttribute(
    'aria-current',
    'true',
  )
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.noResultsDescription)

  // O endereço antigo do filtro de retorno leva à tela da fila.
  await page.goto('/pacientes?filtro=need_return')
  await expect(page).toHaveURL(/\/pacientes\/retorno$/)
})

test('clínica só com pacientes inativos não diz que não há paciente nenhum', async ({ page }) => {
  await db(`update public.patients set status = 'inactive' where organization_id = $1`, [ORG])
  await login(page, ADMIN.email)
  await page.goto('/pacientes')
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.filtered)
  await expect(page.getByTestId('empty-state')).not.toContainText(m.empty.title)
  await db(
    `update public.patients set status = 'active'
      where organization_id = $1 and id <> $2`,
    [ORG, DAVI],
  )
})

test('paginação: 50 por página, anterior e próxima, e página além do fim', async ({ page }) => {
  await db(
    `insert into public.patients (organization_id, full_name, phone_e164)
     select $1, 'Zz Paginação ' || lpad(n::text, 2, '0'), '+3519121970' || lpad(n::text, 2, '0')
       from generate_series(1, 60) n`,
    [ORG],
  )
  await login(page, ADMIN.email)
  await page.goto('/pacientes')
  await expect(page.getByTestId('patient-row')).toHaveCount(50)
  await expect(page.getByTestId('patients-count')).toHaveText(countText(50, 65))
  await expect(page.getByTestId('patient-indicator-active')).toContainText('65')

  await page.getByRole('link', { name: m.pagination.next }).click()
  await expect(page).toHaveURL(/pagina=2/)
  await expect(page.getByTestId('patient-row')).toHaveCount(15)
  await expect(page.getByTestId('patients-count')).toHaveText(countText(15, 65))

  await page.getByRole('link', { name: m.pagination.previous }).click()
  await expect(page.getByTestId('patient-row')).toHaveCount(50)

  // Página além do fim: estado vazio próprio e caminho de volta.
  await page.goto('/pacientes?pagina=9')
  await expect(page.getByTestId('empty-state')).toContainText(m.empty.pageBeyond)
  await page.getByRole('link', { name: m.empty.firstPage }).click()
  await expect(page.getByTestId('patient-row')).toHaveCount(50)
})
