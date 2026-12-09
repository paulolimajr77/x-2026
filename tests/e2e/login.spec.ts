// Login, sessão e clínica ativa contra o Supabase LOCAL com o seed (supabase/seed.sql).
// Pré-requisitos: `pnpm db:start` + `pnpm db:reset`, e .env.local com as variáveis do Next
// (ver .env.example). A consulta ao registro de atividades usa o Postgres local direto.
import { expect, test, type Page } from '@playwright/test'
import { Client } from 'pg'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

// Senha FALSA e pública dos usuários do seed local (a mesma de supabase/seed.sql).
const DEV_PASSWORD = 'senha-dev-local-123'
// URL padrão do Postgres do `supabase start` local (não é segredo; no CI pode vir do ambiente).
const DB_URL =
  process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

const ORG_BR = { id: '0b000000-0000-4000-8000-000000000001', name: 'Clínica Teste BR' }
const ORG_PT = { id: '0b000000-0000-4000-8000-000000000002', name: 'Clínica Teste PT' }
const ADMIN_BR_ID = '0a000000-0000-4000-8000-000000000001'

async function login(page: Page, email: string, password = DEV_PASSWORD) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
}

async function query<T>(sql: string, params: unknown[]): Promise<T[]> {
  const client = new Client({ connectionString: DB_URL })
  await client.connect()
  try {
    return (await client.query(sql, params)).rows as T[]
  } finally {
    await client.end()
  }
}

test('admin.pt entra e vê o Início em pt-PT', async ({ page }) => {
  await login(page, 'admin.pt@teste.local')

  await expect(page).toHaveURL(/\/$/)
  // O título do Início é a saudação com o nome de quem entrou (o desenho não tem "Início" como h1).
  await expect(page.getByRole('heading', { level: 1 })).toContainText('admin.pt')
  await expect(page.getByText(ptPT.home.myDay.title, { exact: true })).toBeVisible()
  await expect(page.getByText(ptBR.home.myDay.title, { exact: true })).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-PT')
  await expect(page.getByTestId('active-clinic-name')).toHaveText(ORG_PT.name)
  // Uma clínica só: o cartão da clínica não vira botão de troca.
  await expect(page.getByTestId('clinic-switcher')).toHaveCount(0)
})

test('usuário de duas clínicas troca de clínica e o nome no menu muda', async ({ page }) => {
  await login(page, 'multi@teste.local')

  // Primeira clínica válida (vínculo mais antigo; empate pelo id): a BR, em pt-BR.
  await expect(page.getByTestId('active-clinic-name')).toHaveText(ORG_BR.name)
  await page.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: ORG_PT.name }).click()

  await expect(page.getByTestId('active-clinic-name')).toHaveText(ORG_PT.name)
  // O idioma acompanha a clínica ativa.
  await expect(page.getByText(ptPT.home.myDay.title, { exact: true })).toBeVisible()

  // E volta.
  await page.getByTestId('clinic-switcher').click()
  await page.getByRole('button', { name: ORG_BR.name }).click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(ORG_BR.name)
  await expect(page.getByText(ptBR.home.myDay.title, { exact: true })).toBeVisible()
})

test('senha errada mostra o erro, não revela se o e-mail existe e gera login_failed', async ({
  page,
}) => {
  // login_failed repetido do mesmo e-mail colapsa em 5 minutos: olhar a janela inteira
  // mantém o teste estável se ele rodar de novo logo em seguida.
  const [{ now }] = await query<{ now: Date }>(`select now() - interval '5 minutes' as now`, [])

  await login(page, 'admin.br@teste.local', 'senha-errada-de-proposito')
  await expect(page.getByTestId('login-error')).toHaveText(ptBR.errors.invalidCredentials)
  await expect(page).toHaveURL(/\/login/)
  // Segunda tentativa errada do mesmo e-mail: não pode virar outra linha.
  await login(page, 'admin.br@teste.local', 'outra-senha-errada')
  await expect(page.getByTestId('login-error')).toHaveText(ptBR.errors.invalidCredentials)

  // E-mail que não existe: exatamente a mesma mensagem.
  const unknown = `ninguem-${Date.now()}@teste.local`
  await login(page, unknown, 'qualquer-coisa-123')
  await expect(page.getByTestId('login-error')).toHaveText(ptBR.errors.invalidCredentials)

  const known = await query<{ organization_id: string; origin: string; entity: string }>(
    `select organization_id::text, origin, entity from app.audit_log
      where action = 'login_failed' and actor_user_id is null
        and metadata ->> 'target_user_id' = $1 and occurred_at >= $2`,
    [ADMIN_BR_ID, now],
  )
  expect(known).toEqual([{ organization_id: ORG_BR.id, origin: 'ui', entity: 'auth.session' }])

  const anonymous = await query<{ organization_id: string | null; metadata: string }>(
    `select organization_id::text, metadata::text from app.audit_log
      where action = 'login_failed' and occurred_at >= $2
        and metadata ->> 'email_sha256' = encode(extensions.digest(lower($1), 'sha256'), 'hex')`,
    [unknown, now],
  )
  expect(anonymous).toHaveLength(1)
  expect(anonymous[0].organization_id).toBeNull()
  // O e-mail nunca fica em claro no registro.
  expect(anonymous[0].metadata).not.toContain('ninguem')
})

test('URL protegida sem sessão redireciona para /login', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)

  await page.goto('/configuracoes?aba=equipe')
  await expect(page).toHaveURL(/\/login\?next=%2Fconfiguracoes%3Faba%3Dequipe$/)
  await expect(page.locator('input[type="email"]')).toBeVisible()

  await page.goto('/no-clinic')
  await expect(page).toHaveURL(/\/login/)
})

test('login com next externo não sai da aplicação', async ({ page, baseURL }) => {
  await page.goto('/login?next=//evil.example/x')
  await page.locator('input[type="email"]').fill('admin.pt@teste.local')
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
  await expect(page).toHaveURL(`${baseURL}/`)
})

test('volta do Google com erro (ex.: conta sem cadastro, signup desligado) cai no login com aviso', async ({
  page,
  baseURL,
}) => {
  await page.goto(
    '/auth/callback?error=access_denied&error_description=Signups+not+allowed&next=//evil.example',
  )
  await expect(page).toHaveURL(`${baseURL}/login?error=oauth`)
  await expect(page.getByTestId('login-error')).toHaveText(ptBR.errors.oauth)

  // Código inválido: mesma saída, sem seguir o next externo.
  await page.goto('/auth/callback?code=codigo-invalido&next=https://evil.example')
  await expect(page).toHaveURL(`${baseURL}/login?error=oauth`)
})

test('cookie active_org adulterado não troca a clínica (vale a do próprio usuário)', async ({
  page,
  context,
  baseURL,
}) => {
  await login(page, 'admin.pt@teste.local')
  await expect(page.getByTestId('active-clinic-name')).toHaveText(ORG_PT.name)

  for (const forged of [
    `${ORG_BR.id}.${'0'.repeat(64)}`, // id da clínica alheia com assinatura falsa
    ORG_BR.id, // só o id, sem assinatura
  ]) {
    await context.addCookies([{ name: 'active_org', value: forged, url: baseURL! }])
    await page.goto('/')
    await expect(page.getByTestId('active-clinic-name')).toHaveText(ORG_PT.name)
    await expect(page.getByText(ORG_BR.name)).toHaveCount(0)
  }
})

// Pessoa e clínica só deste teste: "Sair" encerra todas as sessões da pessoa, e os registros de
// outro teste com a mesma pessoa se misturariam.
const LEAVER: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012c1',
  orgId: '0b000000-0000-4000-8000-0000000012c1',
  slug: 'clinica-sair',
  orgName: 'Clínica do Teste de Saída',
  email: 'quem.sai@teste.local',
  password: DEV_PASSWORD,
  role: 'Profissional',
}

test('sair encerra a sessão e registra logout', async ({ page }) => {
  await createTempMember(LEAVER)
  try {
    const [{ now }] = await query<{ now: Date }>('select now() as now', [])
    await login(page, LEAVER.email)
    await expect(page.getByTestId('active-clinic-name')).toHaveText(LEAVER.orgName)

    // O cartão do usuário mostra o nome (parte do e-mail) e o perfil do próprio vínculo.
    const me = page.getByTestId('user-card')
    await expect(me).toContainText('quem.sai')
    await expect(me).toContainText('Profissional')
    await me.getByRole('button', { name: ptPT.header.logout, exact: true }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)

    const rows = await query<{ action: string }>(
      `select action from app.audit_log
        where actor_user_id = $1 and occurred_at >= $2
          and action in ('login', 'logout') order by id`,
      [LEAVER.userId, now],
    )
    expect(rows.map((r) => r.action)).toEqual(['login', 'logout'])
  } finally {
    await removeTempMember(LEAVER)
  }
})

test('senha errada mantém o e-mail e limpa só a senha', async ({ page }) => {
  // E-mail que não existe: não mistura registros de falha com os outros testes.
  const email = `engano-${Date.now()}@teste.local`
  await login(page, email, 'senha-errada-123')
  await expect(page.getByTestId('login-error')).toHaveText(ptBR.errors.invalidCredentials)
  await expect(page.locator('input[type="password"]')).toHaveValue('')
  await expect(page.locator('input[type="email"]')).toHaveValue(email)
})

test('convite vencido no login orienta a pedir o reenvio à clínica', async ({ page }) => {
  await page.goto('/login?error=invite')
  await expect(page.getByTestId('login-error')).toContainText('peça à clínica que o reenvie')
})
