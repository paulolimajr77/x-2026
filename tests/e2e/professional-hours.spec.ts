// Horário de atendimento de cada profissional (1.45) contra o Supabase LOCAL com o seed.
// Clínica e pessoas próprias, apagadas no fim. Datas: terça e quarta futuras, calculadas aqui.
import { expect, test, type Page } from '@playwright/test'
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import { addTempPerson, createTempMember, removeTempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

// Textos novos (pt-BR): as chaves de i18n ainda não existem; o programador ajusta o i18n para bater.
const TXT = {
  title: 'Horário de atendimento',
  off: 'Desligado, segue o horário da clínica',
  notAttend: 'Não atende',
  add: '+ Adicionar período',
  save: 'Guardar horário',
  confirmOff: (name: string) =>
    `${name} volta a seguir o horário da clínica. Marcações já feitas não mudam.`,
  cancel: 'Cancelar',
  turnOff: 'Desligar',
  refused: (name: string) => `${name} não atende neste dia e horário.`,
}

const s = ptPT.agenda.schedule
const PASSWORD = 'senha-dev-local-123'
const ORG = 'e1450000-0000-4000-8000-00000000000a'
const ADMIN = {
  userId: 'e1450000-0000-4000-8000-000000000001',
  orgId: ORG,
  slug: 'e2e-horario-prof',
  orgName: 'Clínica Horário Profissional',
  email: 'admin.horario@teste145.local',
  password: PASSWORD,
  role: 'admin' as const,
  fullName: 'Ana Gestora',
}
const PAULO = {
  userId: 'e1450000-0000-4000-8000-000000000002',
  orgId: ORG,
  email: 'paulo.horario@teste145.local',
  password: PASSWORD,
  role: 'Profissional' as const,
  fullName: 'Dr. Paulo',
  collaboratorType: 'health_professional' as const,
}
const VIEWER = {
  userId: 'e1450000-0000-4000-8000-000000000003',
  orgId: ORG,
  email: 'leitura.horario@teste145.local',
  password: PASSWORD,
  role: 'Só ver equipe',
  fullName: 'Rita Leitura',
}
const HOURS_ONLY = {
  userId: 'e1450000-0000-4000-8000-000000000004',
  orgId: ORG,
  email: 'horario.horario@teste145.local',
  password: PASSWORD,
  role: 'Só horário',
  fullName: 'Hugo Horário',
}
const SERVICE = 'e1450000-0000-4000-8000-0000000000e1'
const PATIENT = 'e1450000-0000-4000-8000-0000000000f1'

/** Próximo dia da semana ISO (1=segunda..7=domingo) a pelo menos 14 dias de hoje, 'YYYY-MM-DD'. */
function futureWeekday(iso: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + 14)
  while ((d.getUTCDay() || 7) !== iso) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
const TUESDAY = futureWeekday(2)
const WEDNESDAY = futureWeekday(3)

async function cleanup() {
  await removeTempMember(ADMIN)
  await db('delete from auth.users where id = any($1::uuid[])', [
    [PAULO.userId, VIEWER.userId, HOURS_ONLY.userId],
  ])
}

test.beforeAll(async () => {
  await cleanup()
  await createTempMember(ADMIN)
  await db('update public.organizations set max_users = 10 where id = $1', [ORG])
  // Clínica aberta os 7 dias, 08:00–20:00: o horário próprio nasce copiando isto.
  await db(
    `insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
     select $1, d, true, '08:00'::time, '20:00'::time from generate_series(1, 7) d
     on conflict (organization_id, weekday) do update
       set is_open = true, opens_at = excluded.opens_at, closes_at = excluded.closes_at`,
    [ORG],
  )
  // Perfil que vê a equipe mas NÃO tem a permissão nova de editar o horário.
  const [{ id }] = await db<{ id: string }>(
    'insert into public.roles (organization_id, name) values ($1, $2) returning id',
    [ORG, VIEWER.role],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select $1, $2, k, case when c.has_scope then 'team' end
       from unnest($3::text[]) k join public.permission_catalog c on c.key = k`,
    [id, ORG, ['clinic_settings.team_view']],
  )
  // Vê a equipe e edita só o horário (sem team_manage).
  const [{ id: hoursRole }] = await db<{ id: string }>(
    'insert into public.roles (organization_id, name) values ($1, $2) returning id',
    [ORG, HOURS_ONLY.role],
  )
  await db(
    `insert into public.role_permissions (role_id, organization_id, permission_key, scope)
     select $1, $2, k, case when c.has_scope then 'team' end
       from unnest($3::text[]) k join public.permission_catalog c on c.key = k`,
    [hoursRole, ORG, ['clinic_settings.team_view', 'clinic_settings.professional_hours_edit']],
  )
  await addTempPerson(PAULO)
  await addTempPerson(VIEWER)
  await addTempPerson(HOURS_ONLY)
  await db(
    `insert into public.services (id, organization_id, name, duration_min, sells_single,
       sells_package, single_price_cents) values ($1, $2, 'Fisioterapia', 60, true, false, 15000)`,
    [SERVICE, ORG],
  )
  await db(
    `insert into public.patients (id, organization_id, full_name, phone_e164)
     values ($1, $2, 'Maria Horario Teste', '+351912145001')`,
    [PATIENT, ORG],
  )
})
test.afterAll(cleanup)

async function login(page: Page, email: string) {
  await page.goto('/login')
  // Já entrou (reabrir a tela depois de recarregar): o /login redireciona e não pede senha.
  if (page.url().includes('/login')) {
    await page.locator('input[type="email"]').fill(email)
    await page.locator('input[type="password"]').fill(PASSWORD)
    await page.locator('button[type="submit"]').first().click()
  }
  // No celular o nome da clínica fica escondido no cabeçalho: espera sair do /login.
  await page.waitForURL((url) => !url.pathname.includes('/login'))
}

async function openPaulo(page: Page, by = ADMIN.email, via = 'team-edit') {
  await login(page, by)
  await page.goto('/configuracoes/equipe')
  await page.getByTestId('team-row').filter({ hasText: PAULO.email }).getByTestId(via).click()
  return page.getByTestId('side-panel').getByTestId('prof-hours')
}

/** Abre o cartão do dia se ainda estiver fechado (o período 0 só existe com ele aberto). */
async function openDay(hours: ReturnType<Page['getByTestId']>, wd: number) {
  const first = hours.getByTestId(`prof-period-${wd}-0`)
  if (!(await first.isVisible())) await hours.getByTestId(`prof-day-head-${wd}`).click()
}

const label = (hours: ReturnType<Page['getByTestId']>, wd: number) =>
  hours.getByTestId(`prof-day-label-${wd}`)

const panel = (page: Page) => page.getByTestId('side-panel')

async function book(page: Page, date: string, time: string) {
  await page.goto(`/agenda?v=day&d=${date}`)
  await page.getByRole('button', { name: s.button, exact: true }).click()
  const p = panel(page)
  await p.getByPlaceholder(ptPT.patients.picker.placeholder).fill('Maria')
  await p.getByRole('button', { name: /Maria Horario Teste/ }).click()
  await p.getByLabel(s.service, { exact: true }).selectOption({ label: 'Fisioterapia' })
  await p.getByLabel(s.when.professional, { exact: true }).selectOption({ label: 'Dr. Paulo' })
  await p.getByLabel(s.when.date, { exact: true }).fill(date)
  await p.getByLabel(s.when.start, { exact: true }).fill(time)
  await p.getByRole('radio', { name: s.charge.courtesy }).click()
  await p.getByRole('button', { name: s.submit, exact: true }).click()
}

const appointmentsOn = (day: string) =>
  db<{ hhmm: string }>(
    `select to_char(starts_at at time zone 'Europe/Lisbon', 'HH24:MI') as hhmm
       from public.appointments
      where organization_id = $1 and (starts_at at time zone 'Europe/Lisbon')::date = $2::date`,
    [ORG, day],
  )

test('administrador liga o horário próprio, deixa terça e quinta, põe dois períodos e salva', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const hours = await openPaulo(page)
  await expect(hours).toContainText(TXT.title)
  await expect(hours).toContainText(TXT.off)
  await expect(hours.getByTestId('prof-day-2')).toHaveCount(0)

  await hours.getByTestId('prof-hours-toggle').click()
  for (let wd = 1; wd <= 7; wd++) {
    await expect(label(hours, wd)).toHaveText('08:00–20:00') // copiou a clínica
  }

  // Só terça (2) e quinta (4): os outros dias perdem o período.
  for (const wd of [1, 3, 5, 6, 7]) {
    await openDay(hours, wd)
    await hours.getByTestId(`prof-remove-${wd}-0`).click()
    await expect(label(hours, wd)).toHaveText(TXT.notAttend)
  }

  // Terça: 08:00–12:00 e 17:00–20:00.
  await openDay(hours, 2)
  await hours.getByTestId('prof-closes-2-0').selectOption('12:00')
  await hours.getByTestId('prof-add-2').click()
  await expect(hours.getByTestId('prof-opens-2-1')).toHaveValue('13:00') // fim do último + 1 h
  await expect(hours.getByTestId('prof-closes-2-1')).toHaveValue('14:00')
  await hours.getByTestId('prof-closes-2-1').selectOption('20:00')
  await hours.getByTestId('prof-opens-2-1').selectOption('17:00')
  await expect(label(hours, 2)).toHaveText('08:00–12:00 · 17:00–20:00')

  // Nada grava antes de "Salvar horário".
  await page.reload()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const hours2 = await openPaulo(page)
  await expect(hours2.getByTestId('prof-day-2')).toHaveCount(0)

  // Repete e salva.
  await hours2.getByTestId('prof-hours-toggle').click()
  for (const wd of [1, 3, 5, 6, 7]) {
    await openDay(hours2, wd)
    await hours2.getByTestId(`prof-remove-${wd}-0`).click()
  }
  await openDay(hours2, 2)
  await hours2.getByTestId('prof-closes-2-0').selectOption('12:00')
  await hours2.getByTestId('prof-add-2').click()
  await hours2.getByTestId('prof-closes-2-1').selectOption('20:00')
  await hours2.getByTestId('prof-opens-2-1').selectOption('17:00')
  await hours2.getByTestId('prof-hours-save').click()
  await expect(hours2.getByTestId('prof-hours-saved')).toBeVisible()

  // Recarrega, reabre: os dois períodos continuam na etiqueta.
  await page.reload()
  const hours3 = await openPaulo(page)
  await expect(label(hours3, 2)).toHaveText('08:00–12:00 · 17:00–20:00')
  await expect(label(hours3, 3)).toHaveText(TXT.notAttend)
  await expect(label(hours3, 4)).toHaveText('08:00–20:00')

  // Tira o segundo período da terça com a lixeira e salva.
  await openDay(hours3, 2)
  await hours3.getByTestId('prof-remove-2-1').click()
  await hours3.getByTestId('prof-hours-save').click()
  await expect(hours3.getByTestId('prof-hours-saved')).toBeVisible()
  await page.reload()
  const hours4 = await openPaulo(page)
  await expect(label(hours4, 2)).toHaveText('08:00–12:00')
})

test('perfil que vê a equipe mas não edita o horário vê só a leitura', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const hours = await openPaulo(page, VIEWER.email, 'team-hours')
  await expect(hours).toContainText(TXT.title)
  await expect(label(hours, 2)).toHaveText('08:00–12:00')
  await expect(label(hours, 3)).toHaveText(TXT.notAttend)
  // Sem chave editável, sem salvar, sem adicionar, sem lixeira (não existem ou estão desabilitados).
  for (const id of ['prof-hours-toggle', 'prof-hours-save', 'prof-add-2', 'prof-remove-2-0']) {
    const el = hours.getByTestId(id)
    if ((await el.count()) > 0) await expect(el.first()).toBeDisabled()
  }
})

test('perfil com team_view + horário (sem team_manage) abre por "Horário", liga e salva', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, HOURS_ONLY.email)
  await page.goto('/configuracoes/equipe')
  const row = page.getByTestId('team-row').filter({ hasText: PAULO.email })
  await expect(row.getByTestId('team-edit')).toHaveCount(0)
  await row.getByTestId('team-hours').click()
  const hours = panel(page).getByTestId('prof-hours')
  // O horário próprio já está ligado (teste 1): muda só a quinta, de 20:00 para 18:00.
  await openDay(hours, 4)
  await hours.getByTestId('prof-closes-4-0').selectOption('18:00')
  await hours.getByTestId('prof-hours-save').click()
  await expect(hours.getByTestId('prof-hours-saved')).toBeVisible()
  await page.reload()
  await row.getByTestId('team-hours').click()
  await expect(label(panel(page).getByTestId('prof-hours'), 4)).toHaveText('08:00–18:00')
})

test('agendar na quarta é recusado, sem "Agendar mesmo assim"; na terça dentro do horário marca', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, ADMIN.email)

  await book(page, WEDNESDAY, '10:00')
  const p = panel(page)
  await expect(p).toContainText(TXT.refused('Dr. Paulo'))
  await expect(p.getByRole('button', { name: s.submitAnyway, exact: true })).toHaveCount(0)
  // O botão Marcar fica desligado enquanto o dia/horário é recusado; dentro do expediente religa.
  const submit = p.getByRole('button', { name: s.submit, exact: true })
  await expect(submit).toBeDisabled()
  await p.getByLabel(s.when.date, { exact: true }).fill(TUESDAY)
  await p.getByLabel(s.when.start, { exact: true }).fill('09:00')
  await expect(submit).toBeEnabled()
  await p.getByLabel(s.when.date, { exact: true }).fill(WEDNESDAY)
  await p.getByLabel(s.when.start, { exact: true }).fill('10:00')
  await expect(submit).toBeDisabled()
  expect(await appointmentsOn(WEDNESDAY)).toEqual([])

  await book(page, TUESDAY, '09:00')
  await expect(panel(page)).toBeHidden()
  expect(await appointmentsOn(TUESDAY)).toEqual([{ hhmm: '09:00' }])
})

test('no celular (390 px) a seção cabe na tela, sem rolagem lateral', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const hours = await openPaulo(page)
  await openDay(hours, 2)
  await expect(hours.getByTestId('prof-period-2-0')).toBeVisible()
  await expect(hours.getByTestId('prof-add-2')).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflow).toBe(false)
})

test('desligar pede confirmação e, confirmado, a quarta volta a marcar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const hours = await openPaulo(page)
  await hours.getByTestId('prof-hours-toggle').click()
  const dialog = confirmModal(page)
  await expect(dialog).toContainText(TXT.confirmOff('Dr. Paulo'))

  // Cancelar não grava: o horário próprio continua.
  await dialog.getByRole('button', { name: TXT.cancel, exact: true }).click()
  await expect(label(hours, 2)).toHaveText('08:00–12:00')

  await hours.getByTestId('prof-hours-toggle').click()
  await confirmModal(page).getByRole('button', { name: TXT.turnOff, exact: true }).click()
  await expect(hours).toContainText(TXT.off)

  await book(page, WEDNESDAY, '10:00')
  await expect(panel(page)).toBeHidden()
  expect(await appointmentsOn(WEDNESDAY)).toEqual([{ hhmm: '10:00' }])
})
