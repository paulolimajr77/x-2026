// Inteligência › Agentes de IA (2.9) contra o Supabase LOCAL, com AI_TRANSPORT=fake
// (playwright.config.ts). Clínicas e pessoas próprias; canal e chave semeados por SQL.
import { expect, test, type Page } from '@playwright/test'
import { seedAiKey } from './helpers/ai-key'
import { confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

// Os testes recriam as mesmas clínicas: um de cada vez, e a falha de um não pula os outros.
test.describe.configure({ mode: 'default' })

const PASSWORD = 'senha-dev-local-123'
const PATH = '/ia/agentes'
const NAME = 'Receção virtual'
const COPY = 'Receção virtual (cópia)'
const CHANNEL = 'Receção E2E'
const FIRST = 'És a receção virtual da clínica. Responde de forma formal.'
const SECOND = 'És a receção virtual da clínica. Responde com simpatia e frases curtas.'
const THIRD = 'És a receção virtual da clínica. Este rascunho não pode entrar no ar.'

const person = (n: number, org: string, slug: string, role = 'admin'): TempMember => ({
  userId: `e2900000-0000-4000-8000-00000000000${n}`,
  orgId: `e2900000-0000-4000-8000-00000000000${org}`,
  slug: `e2e-agentes-${slug}`,
  orgName: `Agentes ${slug}`,
  email: `agentes.${n}@teste29.local`,
  password: PASSWORD,
  role,
})
const A = person(1, 'a', 'tela-a')
const B = person(2, 'b', 'tela-b')
const NO_MODULE = person(3, 'c', 'sem-modulo')
const VIEWER = person(4, 'a', 'tela-a', 'Só vê agentes')
const EDITOR = person(5, 'a', 'tela-a', 'Edita agentes')

async function removeExtraPeople() {
  await db('delete from auth.users where id = any($1::uuid[])', [[VIEWER.userId, EDITOR.userId]])
}

test.beforeEach(async () => {
  await removeExtraPeople()
  for (const member of [A, B, NO_MODULE]) await createTempMember(member)
  await db('update public.organizations set max_users = 10 where id = $1', [A.orgId])
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     select o, 'ai_agent', true from unnest($1::uuid[]) as o`,
    [[A.orgId, B.orgId]],
  )
  for (const [who, permissions] of [
    [VIEWER, ['ai_channels.agents_view']],
    [EDITOR, ['ai_channels.agents_view', 'ai_channels.agents_edit']],
  ] as const) {
    await db(
      `with r as (
         insert into public.roles (organization_id, name) values ($1, $2)
         returning id, organization_id)
       insert into public.role_permissions (role_id, organization_id, permission_key)
       select r.id, r.organization_id, p from r, unnest($3::text[]) as p`,
      [A.orgId, who.role, permissions],
    )
    await addTempPerson(who)
  }
})

test.afterAll(async () => {
  for (const member of [A, B, NO_MODULE]) await removeTempMember(member)
  await removeExtraPeople()
})

async function seedChannel(orgId: string): Promise<string> {
  const [row] = await db<{ id: string }>(
    `insert into public.channels (organization_id, kind, name, status, webhook_token_hash)
     values ($1, 'whatsapp_waha', $2, 'connected',
             encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'))
     returning id`,
    [orgId, CHANNEL],
  )
  return row!.id
}

/** Chave validada (cifrado falso) escolhida para o uso "Responder o paciente". */
async function seedTurnKey(orgId: string) {
  const id = await seedAiKey(orgId, 'Principal')
  await db('update public.ai_credentials set validated_at = now() where id = $1', [id])
  await db(
    `insert into public.ai_point_models (organization_id, point, provider, model, credential_id)
     values ($1, 'agent_turn', 'openai', 'modelo-a', $2)`,
    [orgId, id],
  )
}

/** Agente com a v1 (FIRST) aposentada e a v2 (SECOND) no ar, direto no banco. */
async function seedAgent(orgId: string, name: string): Promise<string> {
  const channel = await seedChannel(orgId)
  const [agent] = await db<{ id: string }>(
    `insert into public.ai_agents (organization_id, name, purpose)
     values ($1, $2, 'reception') returning id`,
    [orgId, name],
  )
  for (const [number, prompt, status] of [
    [1, FIRST, 'superseded'],
    [2, SECOND, 'published'],
  ] as const) {
    const [version] = await db<{ id: string }>(
      `insert into public.ai_agent_versions
         (organization_id, agent_id, version_number, display_name, system_prompt)
       values ($1, $2, $3, 'Sofia', $4) returning id`,
      [orgId, agent!.id, number, prompt],
    )
    // O canal entra enquanto é rascunho: depois o banco recusa.
    await db(
      `insert into public.ai_agent_version_channels
         (organization_id, agent_version_id, channel_id) values ($1, $2, $3)`,
      [orgId, version!.id, channel],
    )
    await db(
      `update public.ai_agent_versions set status = $2, published_at = now() where id = $1`,
      [version!.id, status],
    )
    if (status === 'published') {
      await db('update public.ai_agents set published_version_id = $2 where id = $1', [
        agent!.id,
        version!.id,
      ])
    }
  }
  return agent!.id
}

const agents = (orgId: string) =>
  db<{ name: string; paused: boolean; live: number | null; prompt: string | null }>(
    `select g.name, g.paused_at is not null as paused,
            v.version_number as live, v.system_prompt as prompt
       from public.ai_agents g
       left join public.ai_agent_versions v on v.id = g.published_version_id
      where g.organization_id = $1 order by g.name`,
    [orgId],
  )

const live = async () => (await agents(A.orgId)).find((g) => g.name === NAME)

async function login(page: Page, who: TempMember) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  // Servidor de desenvolvimento frio: o primeiro carregamento passa de 5 s.
  await expect(page.getByTestId('active-clinic-name')).toHaveText(who.orgName, {
    timeout: 60_000,
  })
}

async function openList(page: Page) {
  await page.goto(PATH)
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes de IA' })).toBeVisible({
    timeout: 60_000,
  })
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const instructions = (page: Page) => page.getByLabel('Instruções', { exact: true })
const listRow = (page: Page, name: string) => {
  const rows = page.getByRole('row').filter({ hasText: name })
  return name === COPY ? rows : rows.filter({ hasNotText: COPY })
}
const versionRow = (page: Page, n: number) =>
  page.getByRole('row').filter({ hasText: new RegExp(`^v${n}`) })

async function saveDraft(page: Page, text: string) {
  await instructions(page).fill(text)
  await button(page, 'Guardar rascunho').click()
  await expect(page.getByText(/Rascunho guardado às \d{2}:\d{2}/)).toBeVisible()
  await expect
    .poll(() =>
      db<{ n: number }>(
        `select count(*)::int as n from public.ai_agent_versions
          where organization_id = $1 and status = 'draft' and system_prompt = $2`,
        [A.orgId, text],
      ),
    )
    .toEqual([{ n: 1 }])
}

async function publish(page: Page, n: number) {
  await button(page, 'Publicar').click()
  const dialog = page.getByRole('dialog', { name: `Publicar a v${n}?` })
  await expect(dialog).toContainText(CHANNEL)
  await dialog.getByRole('button', { name: `Publicar v${n}`, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(new RegExp(`v${n} publicada em`))).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await live())?.live).toBe(n)
}

const openHistory = async (page: Page) => {
  await page.getByRole('tab', { name: 'Desempenho' }).click()
  await expect(page.getByRole('heading', { name: 'Histórico de versões' })).toBeVisible()
}

async function noSideScroll(page: Page, label: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    label,
  ).toBeLessThanOrEqual(0)
}

test('criar, publicar, comparar, voltar, pausar, duplicar e canal desligado (1440 px)', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const channel = await seedChannel(A.orgId)
  await seedTurnKey(A.orgId)
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, A)
  await page.getByRole('link', { name: 'Agentes de IA', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes de IA' })).toBeVisible({
    timeout: 60_000,
  })

  await button(page, 'Criar agente').click()
  const create = page.getByRole('dialog', { name: 'Criar agente' })
  await create.getByLabel('Nome do agente').fill(NAME)
  await create.getByText('Atendimento', { exact: true }).click()
  await create.getByRole('button', { name: 'Criar', exact: true }).click()
  await expect(page).toHaveURL(/\/ia\/agentes\/[0-9a-f-]{36}$/, { timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByText('Nunca publicado · Atendimento')).toBeVisible()
  const agentUrl = page.url()

  await page.getByLabel('Nome com que se apresenta').fill('Sofia')
  await page.getByRole('checkbox', { name: new RegExp(CHANNEL) }).check()
  await saveDraft(page, FIRST)
  await publish(page, 1)
  expect((await live())?.prompt).toBe(FIRST)
  const warning = page.getByText('O rascunho é diferente do que está no ar.')
  await expect(warning).toHaveCount(0)

  // Alterar e guardar não muda o que está no ar.
  await saveDraft(page, SECOND)
  await expect(warning).toBeVisible()
  await expect(page.getByText(/continuam a falar com a v1 até publicar/)).toBeVisible()
  expect((await live())?.prompt).toBe(FIRST)
  await openList(page)
  await expect(listRow(page, NAME)).toContainText('v1 publicada')
  await expect(listRow(page, NAME)).toContainText('Rascunho alterado')
  await expect(listRow(page, NAME)).toContainText(CHANNEL)

  await page.goto(agentUrl)
  await openHistory(page)
  await versionRow(page, 1).getByRole('button', { name: 'Comparar com o rascunho' }).click()
  await expect(page.getByText('O que muda entre a v1 e o rascunho')).toBeVisible()
  await expect(page.getByText(/Responde de forma formal\./)).toBeVisible()
  await expect(page.getByText(/Responde com simpatia e frases curtas\./)).toBeVisible()

  await publish(page, 2)
  expect((await live())?.prompt).toBe(SECOND)
  await expect(warning).toHaveCount(0)

  // Voltar cria a v3 igual à v1; nada é apagado.
  await page.reload()
  await openHistory(page)
  await versionRow(page, 1).getByRole('button', { name: 'Voltar para esta versão' }).click()
  const back = page.getByRole('dialog', { name: 'Voltar para a v1?' })
  await expect(back).toContainText('Cria a v3 igual à v1. Nenhuma versão é apagada.')
  expect((await live())?.live).toBe(2)
  await back.getByRole('button', { name: 'Voltar para a v1', exact: true }).click()
  await expect(page.getByText(/v3 publicada em/)).toBeVisible()
  await expect.poll(async () => (await live())?.live).toBe(3)
  expect((await live())?.prompt).toBe(FIRST)
  for (const n of [1, 2, 3]) await expect(versionRow(page, n)).toHaveCount(1)
  await expect(versionRow(page, 3)).toContainText('No ar')

  // Pausar confirma antes de gravar.
  await openList(page)
  await listRow(page, NAME).getByRole('button', { name: 'Pausar', exact: true }).click()
  await expect(confirmModal(page)).toContainText(NAME)
  expect((await live())?.paused).toBe(false)
  await confirmModal(page).locator('[data-testid$="-yes"]').click()
  await expect(listRow(page, NAME)).toContainText('Pausado')
  expect((await live())?.paused).toBe(true)

  await listRow(page, NAME).locator('button[aria-haspopup="menu"]').click()
  await page.getByRole('menuitem', { name: 'Duplicar' }).click()
  await expect
    .poll(async () => (await agents(A.orgId)).map((g) => [g.name, g.live]))
    .toEqual([
      [NAME, 3],
      [COPY, null],
    ])
  await openList(page)
  await expect(listRow(page, COPY)).toContainText('Nunca publicado')

  // Canal desligado: o motivo à vista e nada publicado.
  await page.goto(agentUrl)
  await saveDraft(page, THIRD)
  await db(`update public.channels set status = 'disconnected' where id = $1`, [channel])
  await page.reload()
  await button(page, 'Publicar').click()
  const blocked = page.getByRole('dialog', { name: 'Publicar a v4?' })
  await expect(blocked.getByRole('button', { name: 'Publicar v4', exact: true })).toBeDisabled()
  await expect(blocked).toContainText(/desligad|desconectad/i)
  expect((await live())?.live).toBe(3)

  expect(await agents(B.orgId)).toEqual([])
})

test('Enter ou espaço no fim do texto não trava o Publicar', async ({ page }) => {
  test.setTimeout(180_000)
  await seedAgent(A.orgId, NAME)
  await seedTurnKey(A.orgId)
  await login(page, A)
  await openList(page)
  await page.getByRole('link', { name: new RegExp(NAME) }).click()
  await expect(instructions(page)).toBeEditable({ timeout: 60_000 })
  // O primeiro guardar cria o rascunho; o erro só aparece ao guardar de novo no mesmo.
  await saveDraft(page, SECOND.replace('curtas', 'breves'))
  await instructions(page).fill(`${THIRD}\n`)
  await button(page, 'Guardar rascunho').click()
  await expect(page.getByText(/Rascunho guardado às \d{2}:\d{2}/)).toBeVisible()
  await expect(page.getByText('O rascunho é diferente do que está no ar.')).toBeVisible()
  await button(page, 'Publicar').click()
  const dialog = page.getByRole('dialog', { name: 'Publicar a v3?' })
  await expect(dialog.getByRole('button', { name: 'Publicar v3', exact: true })).toBeEnabled()
})

test('834 e 390 px: lista e página abrem, usam-se e não rolam de lado', async ({ page }) => {
  test.setTimeout(240_000)
  await seedAgent(A.orgId, NAME)
  await seedTurnKey(A.orgId)
  await login(page, A)
  for (const width of [834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await openList(page)
    await expect(button(page, 'Criar agente')).toBeVisible()
    await noSideScroll(page, `lista ${width}px`)
    await page.getByRole('link', { name: new RegExp(NAME) }).click()
    await expect(instructions(page)).toBeEditable({ timeout: 60_000 })
    await expect(button(page, 'Publicar')).toBeVisible()
    await expect(button(page, 'Guardar rascunho')).toBeVisible()
    await noSideScroll(page, `página ${width}px`)
    await openHistory(page)
    await expect(button(page, 'Voltar para esta versão')).toBeVisible()
    await noSideScroll(page, `histórico ${width}px`)
  }
})

test('só com agents_view: vê lista e página, sem botões de mudar', async ({ page }) => {
  test.setTimeout(180_000)
  const id = await seedAgent(A.orgId, NAME)
  await login(page, VIEWER)
  await openList(page)
  await expect(listRow(page, NAME)).toContainText('v2 publicada')
  for (const name of ['Criar agente', 'Pausar', 'Retomar']) {
    await expect(button(page, name), name).toHaveCount(0)
  }
  await expect(listRow(page, NAME).locator('button[aria-haspopup="menu"]')).toHaveCount(0)

  await page.goto(`${PATH}/${id}`)
  await expect(instructions(page)).toHaveValue(SECOND, { timeout: 60_000 })
  await expect(instructions(page)).toBeDisabled()
  await expect(page.getByLabel('Nome com que se apresenta')).toBeDisabled()
  // Sem permissão de canais, os números continuam à vista (nome e escolha da versão).
  // Agente criado por SQL abre no Completo (interruptor); no Simples é caixa. O número está à vista
  // nos dois, ligado e sem poder mudar.
  const channelControl = page
    .getByRole('checkbox', { name: new RegExp(CHANNEL) })
    .or(page.getByRole('switch', { name: new RegExp(CHANNEL) }))
  await expect(channelControl).toBeChecked()
  await expect(channelControl).toBeDisabled()
  for (const name of ['Publicar', 'Pausar', 'Guardar rascunho', 'Descartar alterações']) {
    await expect(button(page, name), name).toHaveCount(0)
  }
  await openHistory(page)
  await expect(versionRow(page, 1)).toHaveCount(1)
  await expect(button(page, 'Voltar para esta versão')).toHaveCount(0)
})

test('com agents_edit e sem agents_publish: edita, mas não publica nem volta', async ({ page }) => {
  test.setTimeout(180_000)
  const id = await seedAgent(A.orgId, NAME)
  await login(page, EDITOR)
  await page.goto(`${PATH}/${id}`)
  await expect(instructions(page)).toBeEditable({ timeout: 60_000 })
  await saveDraft(page, THIRD)
  await expect(button(page, 'Publicar').and(page.locator(':enabled'))).toHaveCount(0)
  await openHistory(page)
  await expect(versionRow(page, 1)).toHaveCount(1)
  await expect(button(page, 'Voltar para esta versão').and(page.locator(':enabled'))).toHaveCount(0)
  expect((await live())?.live).toBe(2)
})

test('outra clínica: fora da lista e 404; sem o módulo: sem menu e 404', async ({ page }) => {
  test.setTimeout(180_000)
  const other = await seedAgent(B.orgId, 'Segredo da B')
  await seedAgent(A.orgId, NAME)
  await login(page, A)
  await openList(page)
  await expect(listRow(page, NAME)).toHaveCount(1)
  expect(await page.content()).not.toContain('Segredo da B')
  expect((await page.goto(`${PATH}/${other}`))?.status()).toBe(404)

  await page.context().clearCookies()
  await login(page, NO_MODULE)
  await expect(page.getByRole('link', { name: 'Agentes de IA', exact: true })).toHaveCount(0)
  expect((await page.goto(PATH))?.status()).toBe(404)
})

test('editor Completo: configura, guarda, publica, troca de editor sem perder texto e chaves só do administrador', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const agentId = await seedAgent(A.orgId, NAME)
  await seedTurnKey(A.orgId)
  await db(`insert into public.lead_channels (organization_id, name) values ($1, 'Origem E2E')`, [
    A.orgId,
  ])
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, A)
  await page.goto(`${PATH}/${agentId}`)
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible({
    timeout: 60_000,
  })
  await page.getByRole('button', { name: 'Completo', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Quando ele entra em ação' })).toBeVisible()

  await page.getByRole('button', { name: 'Só pacientes', exact: true }).click()
  await page.getByRole('button', { name: 'Não atender', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Origem E2E' }).check()
  await page.getByRole('switch', { name: 'Só no horário de funcionamento' }).check()
  await page.getByLabel('Aviso fora do horário').fill('Estamos fechados. Respondemos na abertura.')
  await page.getByRole('radio', { name: /Intermediária/ }).click()
  // Leitura do paciente que a IA já executa (2.11b-A PR B): liga. Escrita sem execução segue desabilitada.
  await expect(page.getByRole('switch', { name: /Ver o que está em aberto/ })).toBeEnabled()
  await expect(page.getByRole('switch', { name: /Marcar$/ }).first()).toBeDisabled()

  // Trocar de editor não perde o que foi escrito (um estado só).
  await page.getByRole('button', { name: 'Simples', exact: true }).click()
  await expect(instructions(page)).toHaveValue(SECOND)
  await page.getByRole('button', { name: 'Completo', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Só no horário de funcionamento' })).toBeChecked()
  await expect(page.getByLabel('Aviso fora do horário')).toHaveValue(
    'Estamos fechados. Respondemos na abertura.',
  )

  await button(page, 'Guardar rascunho').click()
  await expect(page.getByText(/Rascunho guardado às \d{2}:\d{2}/)).toBeVisible()
  const draft = () =>
    db<{ trigger_config: Record<string, unknown>; tool_ids: string[] }>(
      `select trigger_config, tool_ids from public.ai_agent_versions
        where agent_id = $1 and status = 'draft'`,
      [agentId],
    )
  await expect.poll(async () => (await draft()).length).toBe(1)
  const [saved] = await draft()
  expect(saved!.trigger_config).toMatchObject({
    audience: 'patients',
    business_hours_only: true,
    after_hours_notice: 'Estamos fechados. Respondemos na abertura.',
  })
  expect(saved!.trigger_config.exclude_origin_channel_ids).toHaveLength(1)
  expect(saved!.trigger_config).not.toHaveProperty('origin_channel_ids')
  expect(saved!.tool_ids).toEqual(
    expect.arrayContaining(['service_prices', 'handoff_to_human', 'send_message']),
  )
  expect(saved!.tool_ids).not.toContain('open_balance')
  expect(saved!.tool_ids).not.toContain('propose_sale')

  // A versão publicada leva tudo (e o Simples avisa que há ajuste que ele não mostra).
  await publish(page, 3)
  const [published] = await db<{ trigger_config: Record<string, unknown>; tool_ids: string[] }>(
    `select v.trigger_config, v.tool_ids from public.ai_agents g
       join public.ai_agent_versions v on v.id = g.published_version_id where g.id = $1`,
    [agentId],
  )
  expect(published!.trigger_config).toEqual(saved!.trigger_config)
  expect(published!.tool_ids.sort()).toEqual(saved!.tool_ids.sort())

  // Chaves da clínica (2.0r): nenhum código lê a cobrança ao marcar ainda; a chave aparece "Em breve",
  // desabilitada até para o administrador, e nada é gravado. A gravação com registro de quem e quando
  // segue coberta no banco (pgTAP) e volta à tela quando a tarefa que agenda pela IA publicar.
  const charge = page.getByRole('switch', { name: 'Lançar a cobrança do serviço ao marcar' })
  await expect(charge).toBeDisabled()
  await expect(
    charge.locator('xpath=ancestor::div[contains(@class,"justify-between")][1]'),
  ).toContainText('Em breve')
  await expect(charge).not.toBeChecked()
  expect(
    await db(
      `select 1 from public.ai_agent_versions where agent_id = $1 and status = 'draft'
          and charge_on_booking`,
      [agentId],
    ),
  ).toHaveLength(0)
})

test('editor Completo: quem edita sem ser administrador vê as chaves da clínica desligadas', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const agentId = await seedAgent(A.orgId, NAME)
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, EDITOR)
  await page.goto(`${PATH}/${agentId}`)
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible({
    timeout: 60_000,
  })
  await page.getByRole('button', { name: 'Completo', exact: true }).click()
  const charge = page.getByRole('switch', { name: 'Lançar a cobrança do serviço ao marcar' })
  await expect(charge).toBeVisible()
  await expect(charge).toBeDisabled()
  await expect(page.getByRole('switch', { name: 'Registar dependente e marcar' })).toBeDisabled()
})

test('editor Completo: 834 e 390 px abrem e não rolam de lado', async ({ page }) => {
  test.setTimeout(180_000)
  const agentId = await seedAgent(A.orgId, NAME)
  await login(page, A)
  for (const width of [834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${PATH}/${agentId}`)
    await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible({
      timeout: 60_000,
    })
    await page.getByRole('button', { name: 'Completo', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'O que o agente pode fazer' })).toBeVisible()
    await noSideScroll(page, `completo a ${width} px`)
  }
})

test('2.13 PR B: Assistido e ferramentas sem execução ficam "Em breve", Desempenho com 3 seções e limites de preço gravam', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const agentId = await seedAgent(A.orgId, NAME)
  await seedTurnKey(A.orgId)
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, A)
  await page.goto(`${PATH}/${agentId}`)
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible({ timeout: 60_000 })

  // Modo Assistido: não se escolhe (a IA ficaria muda), com a etiqueta "Em breve".
  const assisted = page.getByRole('button', { name: /^Assistido/ })
  await expect(assisted).toBeDisabled()
  await expect(assisted).toContainText('Em breve')

  // Desempenho: Execuções e Propostas "Em breve", o Histórico segue de pé.
  await openHistory(page)
  await expect(page.getByRole('heading', { name: 'Execuções' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Propostas' })).toBeVisible()
  // Assistido (cabeçalho) + Execuções + Propostas.
  await expect(page.getByText('Em breve')).toHaveCount(3)

  // Editor Completo: ferramenta que a IA ainda não executa não aparece ligável.
  await page.getByRole('tab', { name: 'Configuração' }).click()
  await page.getByRole('button', { name: 'Completo', exact: true }).click()
  const marcar = page.getByRole('switch', { name: /Marcar$/ }).first()
  await expect(marcar).toBeDisabled()
  // Serviços e preços a IA já consulta (2.11b-A): ligáveis, sem "Em breve".
  await expect(page.getByRole('switch', { name: /Ver serviços/ })).toBeEnabled()

  // Limites de preço: campos com "?" e gravação só do administrador.
  const discount = page.getByRole('textbox', { name: /Desconto máximo que a IA pode citar/ })
  const minPrice = page.getByRole('textbox', { name: /Menor preço que a IA pode citar/ })
  await expect(discount).toBeVisible()
  await expect(minPrice).toBeVisible()
  await expect(
    page.getByRole('button', { name: /Ajuda: Desconto máximo que a IA pode citar/ }),
  ).toBeVisible()
  await discount.fill('10')
  await minPrice.fill('80')
  await page.getByRole('button', { name: 'Guardar limites' }).click()
  await expect
    .poll(async () => {
      const [row] = await db<{ d: string | null; m: string | null }>(
        `select v.limits->>'maxDiscountPercent' as d, v.limits->>'minPriceCents' as m
           from app.promise_table_pointers p
           join app.promise_table_versions v
             on v.id = p.version_id and v.organization_id = p.organization_id
          where p.organization_id = $1`,
        [A.orgId],
      )
      return `${row?.d}/${row?.m}`
    })
    .toBe('10/8000')
})

test('2.13 PR C: camadas de segurança com "?" gravam, e a consulta ao material nasce ligada', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const agentId = await seedAgent(A.orgId, `${NAME} camadas`)
  await seedTurnKey(A.orgId)
  // Os dois pontos de IA das camadas: sem modelo neles a tela as desabilita com o motivo.
  await db(
    `insert into public.ai_point_models (organization_id, point, provider, model, credential_id)
     select organization_id, extra.point, provider, model, credential_id
       from public.ai_point_models, unnest($2::text[]) as extra(point)
      where organization_id = $1 and ai_point_models.point = 'agent_turn'`,
    [A.orgId, ['promise_semantic', 'jailbreak_detect']],
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, A)
  await page.goto(`${PATH}/${agentId}`)
  await page.getByRole('button', { name: 'Completo', exact: true }).click()

  // A chave da consulta só aparece com a base de conhecimento ligada no agente, e nasce ligada.
  await page.getByRole('switch', { name: /Usar a base de conhecimento/ }).click()
  await expect(page.getByRole('switch', { name: /Consultar o material antes/ })).toBeChecked()
  await expect(page.getByRole('heading', { name: 'Camadas de segurança' })).toBeVisible()
  // A clínica do teste pode ser pt-BR ou pt-PT: "Detector"/"Detetor", "Revisão de promessa(s)".
  for (const nome of [
    /Ajuda: Dete(c)?tor de manipulação/,
    /Ajuda: Revisão de promessa/,
    /Ajuda: Sem travessão/,
  ]) {
    await expect(page.getByRole('button', { name: nome })).toBeVisible()
  }
  const semantic = page.getByRole('switch', { name: /Revisão de promessa/ })
  await expect(semantic).not.toBeChecked()
  await semantic.click()
  // Ligar e desligar camada pedem confirmação (regra do projeto).
  await page.getByRole('dialog').getByRole('button', { name: 'Ligar', exact: true }).click()
  await expect
    .poll(async () => {
      const [row] = await db<{ enabled: boolean }>(
        `select enabled from public.org_guardrail_layers
          where organization_id = $1 and layer = 'promessa_semantica'`,
        [A.orgId],
      )
      return row?.enabled
    })
    .toBe(true)
  await page.reload()
  await page.getByRole('button', { name: 'Completo', exact: true }).click()
  await expect(semantic).toBeChecked()
})
