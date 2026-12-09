// Equipe (1.6) contra o Supabase LOCAL com o seed. O app roda com EMAIL_TRANSPORT=log: o convite
// vai para a caixa de saída de arquivo (helpers/outbox.ts). Os testes mexem na clínica PT do seed:
// um de cada vez, e cada um deixa a clínica como achou.
import { expect, test, type Page } from '@playwright/test'
import { Client } from 'pg'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { DB_URL, db } from './helpers/db'
import { acceptLink, readOutbox, waitForOutbox } from './helpers/outbox'
import { ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'
import { accept, dismiss, expectConfirm } from './helpers/confirm'

test.describe.configure({ mode: 'serial' })

const DEV_PASSWORD = 'senha-dev-local-123'
const ORG_PT = '0b000000-0000-4000-8000-000000000002'
const ADMIN_PT = '0a000000-0000-4000-8000-000000000002'
const ADMIN_BR = '0a000000-0000-4000-8000-000000000001'
const PLATFORM = '0e000000-0000-4000-8000-0000000000e6'
const T = ptPT.team
const NEW_EMAIL = 'recepcao@teste.local'

async function login(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible()
}

// A clínica PT do seed tem 3 pessoas ativas; o plano de teste comporta 5.
async function reset(max = 5) {
  // Limite de 3 pedidos de e-mail por hora por endereço: cada teste começa do zero.
  await db('delete from app.email_requests')
  await db(
    `delete from auth.users where email in ($1, 'reenvio@teste.local', 'corrida1@teste.local', 'corrida2@teste.local')`,
    [NEW_EMAIL],
  )
  await db('delete from public.memberships where organization_id = $1 and user_id = $2', [
    ORG_PT,
    ADMIN_BR,
  ])
  await db('update public.organizations set max_users = $2 where id = $1', [ORG_PT, max])
}

test.beforeEach(async () => reset())
test.afterAll(async () => {
  await reset(10)
})

async function openInvite(page: Page) {
  await page.goto('/configuracoes/equipe')
  await page.getByTestId('team-invite').click()
  return page.getByTestId('side-panel')
}

async function fillInvite(page: Page, email: string, message = '') {
  const panel = page.getByTestId('side-panel')
  await panel.getByLabel(T.fields.email, { exact: true }).fill(email)
  await panel.getByLabel(T.fields.jobTitle, { exact: true }).fill('Recepção')
  // O perfil "Profissional" só aparece para profissional de saúde.
  await panel.getByTestId('type-health_professional').check()
  await panel.getByLabel(T.fields.role, { exact: true }).selectOption({ label: 'Profissional' })
  if (message) await panel.getByLabel(T.fields.message, { exact: true }).fill(message)
  return panel
}

// A caixa de saída acumula entre execuções: cada teste lê só as mensagens NOVAS.
const sentCount = (to: string) => readOutbox(to).length
async function newMails(to: string, before: number, n: number) {
  return (await waitForOutbox(to, before + n)).slice(before)
}

const submit = (page: Page) =>
  page.getByTestId('side-panel').getByRole('button', { name: T.invite.send })

test('admin.pt convida recepcao: linha "Convidado", e-mail com a mensagem e o convidado entra', async ({
  page,
  browser,
}) => {
  await login(page, 'admin.pt@teste.local')
  const before = sentCount(NEW_EMAIL)
  await page.goto('/configuracoes/equipe')
  await expect(page.getByTestId('team-usage-count')).toHaveText('3 de 5 em uso')

  await openInvite(page)
  await fillInvite(page, NEW_EMAIL, 'Bem-vinda à equipa!')
  await submit(page).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  const row = page.getByTestId('team-row').filter({ hasText: NEW_EMAIL })
  await expect(row.getByTestId('team-status')).toHaveText(T.pending.badge) // 1.36-l: convidado em "Convites pendentes"
  await expect(page.getByTestId('team-usage-count')).toHaveText('4 de 5 em uso')

  const [mail] = await newMails(NEW_EMAIL, before, 1)
  expect(mail.text).toContain('Bem-vinda à equipa!')
  expect(mail.subject).toContain('Clínica Teste PT')

  const [m] = await db<{
    status: string
    collaborator_type: string
    job_title: string
    invited_by: string
    organization_id: string
  }>(
    `select m.status, m.collaborator_type, m.job_title, m.invited_by, m.organization_id
       from public.memberships m join auth.users u on u.id = m.user_id where u.email = $1`,
    [NEW_EMAIL],
  )
  expect(m).toEqual({
    status: 'invited',
    collaborator_type: 'health_professional',
    job_title: 'Recepção',
    invited_by: ADMIN_PT,
    organization_id: ORG_PT,
  })

  // O convidado abre o link, continua, define a senha e cai no Início da clínica.
  const guest = await (await browser.newContext()).newPage()
  await guest.goto(acceptLink(mail))
  await guest.getByTestId('accept-continue').click()
  await expect(guest).toHaveURL(/\/auth\/set-password/)
  await guest.locator('input[type="password"]').fill('senha-nova-123456')
  await guest.locator('button[type="submit"]').click()
  await expect(guest.getByTestId('active-clinic-name')).toHaveText('Clínica Teste PT')
  await guest.context().close()

  await page.reload()
  await expect(row.getByTestId('team-status')).toHaveText(T.status.active)
  const [after] = await db<{ status: string }>(
    `select m.status from public.memberships m join auth.users u on u.id = m.user_id where u.email = $1`,
    [NEW_EMAIL],
  )
  expect(after.status).toBe('active')
})

test('reenviar convite gera link novo que funciona; cancelar libera a vaga', async ({
  page,
  browser,
}) => {
  const before = sentCount('reenvio@teste.local')
  await login(page, 'admin.pt@teste.local')
  await openInvite(page)
  await fillInvite(page, 'reenvio@teste.local')
  await submit(page).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const row = page.getByTestId('team-row').filter({ hasText: 'reenvio@teste.local' })
  await expect(row).toBeVisible()
  await newMails('reenvio@teste.local', before, 1)

  await row.getByTestId('team-menu').click()
  await row.getByTestId('team-resend').click()
  // Reenviar manda e-mail: pede confirmação (1.26b); Cancelar não manda nada.
  await expectConfirm(page, 'reenvio@teste.local')
  await dismiss(page)
  expect(sentCount('reenvio@teste.local')).toBe(before + 1)
  await row.getByTestId('team-menu').click()
  await row.getByTestId('team-resend').click()
  await accept(page, ptPT.confirmations.inviteResend.yes)
  await expect(page.getByTestId('team-message')).toHaveText(T.actions.resent)
  const mails = await newMails('reenvio@teste.local', before, 2)
  expect(mails).toHaveLength(2)

  // O link novo funciona (conta ainda sem aceite: convite de novo, define a senha).
  const guest = await (await browser.newContext()).newPage()
  await guest.goto(acceptLink(mails[1]))
  await guest.getByTestId('accept-continue').click()
  await expect(guest).toHaveURL(/\/auth\/set-password/)
  await guest.context().close()

  // Cancelar (convite de outra pessoa, ainda pendente) libera a vaga.
  await page.reload()
  await expect(page.getByTestId('team-usage-count')).toHaveText('4 de 5 em uso')
  await row.getByTestId('team-menu').click()
  await row.getByTestId('team-cancel-invite').click()
  await expectConfirm(page, 'reenvio@teste.local')
  await dismiss(page)
  await expect(row.getByTestId('team-menu')).toBeFocused()
  await expect(row).toHaveCount(1)
  await row.getByTestId('team-menu').click()
  await row.getByTestId('team-cancel-invite').click()
  await accept(page, ptPT.confirmations.inviteCancel.yes)
  await expect(row).toHaveCount(0)
  await expect(page.getByTestId('team-usage-count')).toHaveText('3 de 5 em uso')
})

test('último usuário do plano: aviso; clínica cheia: o banco recusa e nada é criado', async ({
  page,
}) => {
  await db('update public.organizations set max_users = 4 where id = $1', [ORG_PT])
  await login(page, 'admin.pt@teste.local')
  await openInvite(page)
  await expect(page.getByTestId('invite-last-seat')).toBeVisible()
  await fillInvite(page, NEW_EMAIL)
  await submit(page).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  await expect(page.getByTestId('team-usage-count')).toHaveText('4 de 4 em uso')

  await page.getByTestId('team-invite').click()
  await fillInvite(page, 'reenvio@teste.local')
  await submit(page).click()
  await expect(page.getByTestId('invite-error')).toHaveText(T.errors.userLimitReached)
  const [{ n }] = await db<{ n: number }>(
    `select count(*)::int as n from auth.users where email = 'reenvio@teste.local'`,
  )
  expect(n).toBe(0)
})

test('pessoa que já tem conta recebe link de entrada e o vínculo vira ativo no primeiro acesso', async ({
  page,
  browser,
}) => {
  const before = sentCount('admin.br@teste.local')
  await login(page, 'admin.pt@teste.local')
  await openInvite(page)
  await fillInvite(page, 'admin.br@teste.local')
  await submit(page).click()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)

  const [mail] = await newMails('admin.br@teste.local', before, 1)
  expect(mail.subject).toContain('Clínica Teste PT')
  expect(acceptLink(mail)).toContain('type=magiclink')
  const guest = await (await browser.newContext()).newPage()
  await guest.goto(acceptLink(mail))
  await guest.getByTestId('accept-continue').click()
  await expect(guest.getByTestId('active-clinic-name')).toBeVisible()
  await guest.context().close()

  const [m] = await db<{ status: string }>(
    'select status from public.memberships where organization_id = $1 and user_id = $2',
    [ORG_PT, ADMIN_BR],
  )
  expect(m.status).toBe('active')
})

test('Profissional não acessa a tela de equipe (404)', async ({ page }) => {
  await login(page, 'prof.pt@teste.local')
  const res = await page.goto('/configuracoes/equipe')
  expect(res?.status()).toBe(404)
})

test('duas pessoas convidando ao mesmo tempo para a última vaga: só um convite passa', async () => {
  await db('update public.organizations set max_users = 4 where id = $1', [ORG_PT])
  await db(
    `insert into auth.users (id, email, email_confirmed_at)
     values (gen_random_uuid(), 'corrida1@teste.local', now()), (gen_random_uuid(), 'corrida2@teste.local', now())
     `,
  )
  const [{ id: role }] = await db<{ id: string }>(
    `select id from public.roles where organization_id = $1 and name = 'Profissional'`,
    [ORG_PT],
  )

  const open = async () => {
    const c = new Client({ connectionString: DB_URL })
    await c.connect()
    await c.query('begin')
    await c.query('set local role authenticated')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: ADMIN_PT, role: 'authenticated', aal: 'aal1' }),
    ])
    return c
  }
  const invite = (c: Client, email: string) =>
    c.query('select public.team_add_invited($1, $2, $3, $4, null, null)', [
      ORG_PT,
      email,
      role,
      'health_professional',
    ])

  const first = await open()
  const second = await open()
  try {
    await invite(first, 'corrida1@teste.local') // ocupa a última vaga e segura a trava da clínica
    let secondDone = false
    const secondCall = invite(second, 'corrida2@teste.local').then(
      () => ({ ok: true as const }),
      (e: Error & { code?: string }) => ({ ok: false as const, message: e.message, code: e.code }),
    )
    void secondCall.then(() => (secondDone = true))
    await new Promise((r) => setTimeout(r, 700))
    expect(secondDone).toBe(false) // espera a trava: não decide com a contagem velha
    await first.query('commit')
    const result = await secondCall
    expect(result).toEqual({ ok: false, message: 'user_limit_reached', code: 'P0L20' })
  } finally {
    await first.end()
    await second.end()
  }
  const [{ n }] = await db<{ n: number }>(
    `select count(*)::int as n from public.memberships where organization_id = $1 and status in ('active', 'invited')`,
    [ORG_PT],
  )
  expect(n).toBe(4)
})

test('administrador da plataforma muda o máximo de usuários; abaixo do uso é recusado', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await ensurePlatformAdmin(PLATFORM, 'plataforma.equipe@teste.local')
  await platformLoginWithMfa(page, PLATFORM, 'plataforma.equipe@teste.local')
  await page.goto(`/admin/clinics/${ORG_PT}`)
  await expect(page.getByTestId('max-users-usage')).toContainText('3')

  await page.getByTestId('max-users-form').getByRole('spinbutton').fill('7')
  await page
    .getByTestId('max-users-form')
    .getByRole('button', { name: ptBR.admin.detail.save })
    .click()
  await expect
    .poll(
      async () =>
        (
          await db<{ max_users: number }>(
            'select max_users from public.organizations where id = $1',
            [ORG_PT],
          )
        )[0].max_users,
    )
    .toBe(7)

  await page.reload() // a página se atualiza sozinha depois de salvar: recarrega para não disputar
  await expect(page.getByTestId('max-users-form').getByRole('spinbutton')).toHaveValue('7')
  await page.getByTestId('max-users-form').getByRole('spinbutton').fill('2')
  await page
    .getByTestId('max-users-form')
    .getByRole('button', { name: ptBR.admin.detail.save })
    .click()
  await expect(page.getByTestId('admin-error')).toHaveText(ptBR.admin.errors.belowCurrentUsage)
})

// O envio não pode "zerar" o formulário: quem teve o convite recusado reenvia o que escolheu.
test('convite recusado mantém o perfil escolhido; reenviar sem editar convida com esse perfil', async ({
  page,
}) => {
  await db('update public.organizations set max_users = 3 where id = $1', [ORG_PT])
  await login(page, 'admin.pt@teste.local')
  await openInvite(page)
  const panel = await fillInvite(page, NEW_EMAIL, 'Olá')
  const role = panel.getByLabel(T.fields.role, { exact: true })
  const [{ id: professional }] = await db<{ id: string }>(
    `select id from public.roles where organization_id = $1 and name = 'Profissional'`,
    [ORG_PT],
  )

  await submit(page).click()
  await expect(page.getByTestId('invite-error')).toHaveText(T.errors.userLimitReached)
  // O que a pessoa escolheu continua na tela.
  await expect(role).toHaveValue(professional)
  await expect(panel.getByLabel(T.fields.email, { exact: true })).toHaveValue(NEW_EMAIL)
  await expect(panel.getByTestId('type-health_professional')).toBeChecked()

  await db('update public.organizations set max_users = 5 where id = $1', [ORG_PT])
  // Segura o envio para ver o estado "enviando".
  await page.route('**/configuracoes/equipe', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  await submit(page).click()
  await expect(panel.getByRole('button', { name: T.invite.sending })).toBeDisabled()
  await expect(page.getByTestId('side-panel')).toHaveCount(0)
  const [m] = await db<{ role_id: string; collaborator_type: string }>(
    `select m.role_id, m.collaborator_type from public.memberships m
       join auth.users u on u.id = m.user_id where u.email = $1 and m.organization_id = $2`,
    [NEW_EMAIL, ORG_PT],
  )
  expect(m).toEqual({ role_id: professional, collaborator_type: 'health_professional' })
})

// Clínica própria: o único administrador tentando virar Profissional é recusado pelo banco.
const EDITOR: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012d1',
  orgId: '0b000000-0000-4000-8000-0000000012d1',
  slug: 'clinica-edicao-recusada',
  orgName: 'Clínica da Edição Recusada',
  email: 'edicao.recusada@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

const EDITOR_OTHER: TempMember = {
  userId: '0a000000-0000-4000-8000-0000000012d2',
  orgId: '0b000000-0000-4000-8000-0000000012d2',
  slug: 'clinica-edicao-outra',
  orgName: 'Clínica da Segunda Pessoa',
  email: 'edicao.outra@teste.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

// Na própria ficha o perfil é só leitura (1.6-fix2); a recusa vem ao editar OUTRA pessoa que
// saiu da equipe enquanto a ficha estava aberta.
test('edição recusada mantém o perfil e o cargo escolhidos', async ({ page }) => {
  await createTempMember(EDITOR)
  await createTempMember(EDITOR_OTHER)
  // Uma segunda pessoa (sozinha, a tela mostra o estado vazio, sem lista).
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, 'health_professional', 'active', r.id
       from public.roles r where r.organization_id = $1::uuid and r.name = 'Profissional'`,
    [EDITOR.orgId, EDITOR_OTHER.userId],
  )
  try {
    await login(page, EDITOR.email)
    await page.goto('/configuracoes/equipe')
    await page
      .getByTestId('team-row')
      .filter({ hasText: EDITOR_OTHER.email })
      .getByTestId('team-edit')
      .click()
    const panel = page.getByTestId('side-panel')
    const role = panel.getByLabel(T.fields.role, { exact: true })
    await role.selectOption({ label: 'Administrador(a)' })
    const chosen = await role.inputValue()
    await panel.getByLabel(T.fields.jobTitle, { exact: true }).fill('Fisioterapeuta')
    await db('delete from public.memberships where organization_id = $1 and user_id = $2', [
      EDITOR.orgId,
      EDITOR_OTHER.userId,
    ])
    await panel.getByRole('button', { name: T.edit.save }).click()
    await expect(page.getByTestId('edit-error')).toHaveText(T.errors.notFound)
    await expect(role).toHaveValue(chosen)
    await expect(panel.getByLabel(T.fields.jobTitle, { exact: true })).toHaveValue('Fisioterapeuta')
  } finally {
    await removeTempMember(EDITOR)
    await removeTempMember(EDITOR_OTHER)
  }
})
