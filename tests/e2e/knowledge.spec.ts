// Inteligência › Conhecimento (2.12c) contra o Supabase LOCAL, com o worker do webServer e
// AI_TRANSPORT=fake (embedding falso: textos que dividem palavras ficam parecidos). Clínicas e
// pessoas próprias; a chave de IA (cifrada de verdade, com a chave falsa dos testes) e o módulo
// são semeados por SQL. Roda no projeto "worker" porque é o worker que lê os materiais.
import { createCipheriv, randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { makePdf } from '../unit/helpers/pdf'
import { accept } from './helpers/confirm'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

// Os testes recriam as mesmas clínicas: um de cada vez.
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const PASSWORD = 'senha-dev-local-123'
const PATH = '/ia/conhecimento'
const APP_KEY = Buffer.from('teste-e2e-chave-falsa-32-bytes!!')
const NAME = 'Estacionamento'
const TEXT = 'Onde estacionar? Há um parque público na Rua do Exemplo, a dois minutos a pé.'

const person = (n: number, org: string, slug: string, role = 'admin'): TempMember => ({
  userId: `e21c0000-0000-4000-8000-00000000000${n}`,
  orgId: `e21c0000-0000-4000-8000-00000000000${org}`,
  slug: `e2e-conhecimento-${slug}`,
  orgName: `Conhecimento ${slug}`,
  email: `conhecimento.${n}@teste212c.local`,
  password: PASSWORD,
  role,
})
const A = person(1, 'a', 'a')
const B = person(2, 'b', 'b')
const NO_MODULE = person(3, 'c', 'sem-modulo')
const VIEWER = person(4, 'a', 'a', 'Só vê agentes')

/** Mesmo formato de lib/crypto/aes-gcm.ts, que não pode ser importado fora do Next (server-only). */
function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', APP_KEY, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((p) => p.toString('base64url'))].join('.')
}

async function seedEmbeddingKey(orgId: string) {
  const [key] = await db<{ credential_id: string }>(
    `with c as (
       insert into public.ai_credentials
         (organization_id, provider, label, key_last4, terms_ack_at, models_available, validated_at)
       values ($1, 'openai', 'Principal', 'aaaa', now(), array['modelo-a'], now()) returning id)
     insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
     select c.id, $1, $2 from c
     returning credential_id`,
    [orgId, encrypt('chave-ok-conhecimento', `ai:org:${orgId}:openai`)],
  )
  // Uso especialista (embedding) só vale com escolha própria por uso: o modelo padrão é de conversa.
  await db(
    `insert into public.ai_point_models (organization_id, point, provider, model, credential_id)
     select $1, p, 'openai', 'text-embedding-3-small', $2 from unnest(array['kb_index', 'kb_search']) p`,
    [orgId, key.credential_id],
  )
  await db('update public.organizations set ai_own_keys_first = true where id = $1', [orgId])
}

async function cleanOrg(orgId: string) {
  await db('delete from public.knowledge_sources where organization_id = $1', [orgId])
  // Os arquivos ficam no Storage sem chave para a tabela: sem isto sobram de uma rodada à outra.
  // (o Storage só aceita apagar a tabela com este aviso, na mesma transação; o id é constante do teste)
  await db(
    `select set_config('storage.allow_delete_query', 'true', true);
     delete from storage.objects where bucket_id = 'knowledge' and name like '${orgId}/%'`,
  )
}

test.beforeAll(async () => {
  await db('delete from auth.users where id = $1', [VIEWER.userId])
  for (const member of [A, B, NO_MODULE]) await createTempMember(member)
  await db('update public.organizations set max_users = 10 where id = $1', [A.orgId])
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     select o, 'ai_agent', true from unnest($1::uuid[]) as o`,
    [[A.orgId, B.orgId]],
  )
  await db(
    `with r as (
       insert into public.roles (organization_id, name) values ($1, $2)
       returning id, organization_id)
     insert into public.role_permissions (role_id, organization_id, permission_key)
     select r.id, r.organization_id, 'ai_channels.agents_view' from r`,
    [A.orgId, VIEWER.role],
  )
  await addTempPerson(VIEWER)
  await seedEmbeddingKey(A.orgId)
  await seedEmbeddingKey(B.orgId)
})

test.afterAll(async () => {
  for (const orgId of [A.orgId, B.orgId]) await cleanOrg(orgId)
  for (const member of [A, B, NO_MODULE]) await removeTempMember(member)
  await db('delete from auth.users where id = $1', [VIEWER.userId])
})

async function login(page: Page, who: TempMember) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(who.orgName, { timeout: 60_000 })
}

async function openScreen(page: Page) {
  await page.goto(PATH)
  await expect(page.getByRole('heading', { level: 1, name: 'Conhecimento' })).toBeVisible({
    timeout: 60_000,
  })
}

const panel = (page: Page) => page.getByTestId('side-panel')
const rowOf = (page: Page, name: string) =>
  page.getByTestId('material-row').filter({ hasText: name })
/** A linha vira "Pronto". O Realtime ao vivo não roda no E2E (o CSP do navegador local bloqueia o
 * socket para 127.0.0.1): relê a página até o worker terminar. */
async function expectReady(page: Page, name: string) {
  await expect(async () => {
    await page.reload()
    await expect(rowOf(page, name).getByText('Pronto')).toBeVisible({ timeout: 4000 })
  }).toPass({ timeout: 60_000, intervals: [2000] })
}
const count = async (orgId: string, name: string) =>
  (
    await db<{ n: number }>(
      `select count(*)::int as n from public.knowledge_sources
        where organization_id = $1 and name = $2`,
      [orgId, name],
    )
  )[0].n

test('clínica sem material mostra o vazio; outra clínica não vê o material da primeira', async ({
  page,
  browser,
}) => {
  await cleanOrg(A.orgId)
  await login(page, A)
  await openScreen(page)
  await expect(page.getByText('O agente ainda não conhece a clínica')).toBeVisible()

  await page.getByRole('button', { name: 'Colar um texto' }).click()
  await panel(page).getByLabel('Nome do material').fill(NAME)
  await panel(page).getByLabel('Texto', { exact: true }).fill(TEXT)
  // Duplo clique vale um material só.
  await panel(page).getByRole('button', { name: 'Guardar', exact: true }).dblclick()
  await expect(panel(page)).toHaveCount(0)
  await expect(rowOf(page, NAME)).toBeVisible()
  await expect.poll(() => count(A.orgId, NAME)).toBe(1)

  // O worker lê e a linha vira "Pronto".
  await expectReady(page, NAME)
  await expect(page.getByTestId('knowledge-summary')).toContainText('1 material · 1 pronto')

  const other = await browser.newContext()
  const otherPage = await other.newPage()
  await login(otherPage, B)
  await openScreen(otherPage)
  await expect(otherPage.getByText('O agente ainda não conhece a clínica')).toBeVisible()
  await expect(otherPage.getByText(NAME)).toHaveCount(0)
  await other.close()
})

test('Testar busca acha o material; pergunta sem relação oferece criar um material', async ({
  page,
}) => {
  await login(page, A)
  await openScreen(page)
  await page.getByRole('button', { name: 'Testar busca' }).click()
  await panel(page).getByLabel('Pergunta do paciente').fill('onde estacionar parque público')
  await panel(page).getByRole('button', { name: 'Procurar' }).click()
  const hits = page.getByTestId('search-hits')
  await expect(hits).toContainText(NAME)
  await expect(hits).toContainText('Rua do Exemplo')
  await expect(hits).toContainText(/Muito parecido|Parecido/)

  await panel(page).getByLabel('Pergunta do paciente').fill('zzz qqq xxx')
  await panel(page).getByRole('button', { name: 'Procurar' }).click()
  await expect(page.getByTestId('search-none')).toContainText('Nada parecido o suficiente.')
  await panel(page).getByRole('button', { name: 'Criar material com esta pergunta' }).click()
  await expect(panel(page).getByLabel('Texto', { exact: true })).toHaveValue(/zzz qqq xxx/)
  // A busca de teste não grava as buscas do agente.
  const [searches] = await db<{ n: number }>(
    'select count(*)::int as n from app.knowledge_searches where organization_id = $1',
    [A.orgId],
  )
  expect(searches.n).toBe(0)
})

test('Ver trechos, editar o texto, arquivar e restaurar', async ({ page }) => {
  await login(page, A)
  await openScreen(page)
  const row = rowOf(page, NAME)

  await row.getByTestId('material-menu').click()
  await page.getByRole('menuitem', { name: 'Ver trechos' }).click()
  await expect(page.getByTestId('chunks-list')).toContainText('Rua do Exemplo')
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: 'Editar', exact: true }).click()
  await expect(panel(page).getByLabel('Texto', { exact: true })).toHaveValue(TEXT)
  await panel(page)
    .getByLabel('Texto', { exact: true })
    .fill(`${TEXT} Os primeiros trinta minutos são grátis.`)
  await panel(page).getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(panel(page)).toHaveCount(0)
  await expectReady(page, NAME)

  await row.getByTestId('material-menu').click()
  await page.getByRole('menuitem', { name: 'Arquivar' }).click()
  await accept(page, 'Arquivar')
  await expect(rowOf(page, NAME)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Arquivados' }).click()
  await expect(rowOf(page, NAME)).toBeVisible()
  await rowOf(page, NAME).getByTestId('material-menu').click()
  await page.getByRole('menuitem', { name: 'Restaurar' }).click()
  await accept(page, 'Restaurar')
  await expect(rowOf(page, NAME)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Ativos' }).click()
  await expect(rowOf(page, NAME)).toBeVisible()
})

test('envio de arquivo: .md entra; PDF só imagem, extensão falsa e 21 MB são recusados', async ({
  page,
}) => {
  await login(page, A)
  await openScreen(page)
  const open = async () => {
    await page.getByRole('button', { name: 'Adicionar material' }).click()
    await panel(page).getByRole('tab', { name: 'Enviar ficheiro' }).click()
  }
  const file = (name: string, buffer: Buffer, mimeType = 'application/octet-stream') =>
    panel(page).getByTestId('material-file').setInputFiles({ name, mimeType, buffer })
  const send = () => panel(page).getByRole('button', { name: 'Enviar', exact: true }).click()

  await open()
  await file('preparo.md', Buffer.from('# Como preparar a primeira consulta\nTraga os exames.'))
  await send()
  await expect(panel(page)).toHaveCount(0)
  await expectReady(page, 'preparo')
  await expect(rowOf(page, 'preparo')).toContainText('preparo.md')

  // PDF digitalizado: o erro fica no painel, sem "Tentar de novo" (repetir falharia igual).
  await open()
  await file('folheto.pdf', Buffer.from(makePdf([{ image: true }])), 'application/pdf')
  await send()
  await expect(page.getByTestId('material-sheet-error')).toContainText(
    'Não consegui ler o texto deste PDF',
  )
  await expect(panel(page).getByRole('button', { name: 'Tentar de novo' })).toHaveCount(0)
  await expect(panel(page).getByRole('button', { name: 'Colar o texto' })).toBeVisible()
  await panel(page).getByRole('button', { name: 'Fechar' }).last().click()

  // Executável com nome de PDF: o conteúdo manda, não a extensão.
  await open()
  await file('falso.pdf', Buffer.from('MZ isto não é um PDF'), 'application/pdf')
  await send()
  await expect(page.getByTestId('material-sheet-error')).toContainText('Não consegui abrir')
  await panel(page).getByRole('button', { name: 'Fechar' }).last().click()

  // 21 MB: recusado pelo servidor.
  await open()
  await file('enorme.txt', Buffer.alloc(21 * 1024 * 1024, 'a'), 'text/plain')
  await send()
  await expect(page.getByTestId('material-sheet-error')).toContainText('20 MB')
  await panel(page).getByRole('button', { name: 'Fechar' }).last().click()

  // Nada disso virou material.
  for (const name of ['folheto', 'falso', 'enorme']) expect(await count(A.orgId, name)).toBe(0)
  // E nenhum arquivo ficou órfão no Storage dessa clínica além dos dos materiais.
  const [files] = await db<{ n: number }>(
    `select count(*)::int as n from storage.objects
      where bucket_id = 'knowledge' and name like $1`,
    [`${A.orgId}/%`],
  )
  const [sources] = await db<{ n: number }>(
    `select count(*)::int as n from public.knowledge_sources where organization_id = $1`,
    [A.orgId],
  )
  expect(files.n).toBe(sources.n)
})

test('quem só vê não adiciona nem edita; clínica sem o módulo não abre a tela', async ({
  page,
  browser,
}) => {
  await login(page, VIEWER)
  await openScreen(page)
  await expect(page.getByRole('button', { name: 'Testar busca' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adicionar material' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Editar', exact: true })).toHaveCount(0)

  const other = await browser.newContext()
  const otherPage = await other.newPage()
  await login(otherPage, NO_MODULE)
  const response = await otherPage.goto(PATH)
  expect(response?.status()).toBe(404)
  await other.close()
})

test('no celular (390 px) a lista vira cartões e nada passa da largura', async ({ page }) => {
  await login(page, A)
  // O nome da clínica só aparece na barra do computador: entra primeiro, estreita depois.
  await page.setViewportSize({ width: 390, height: 844 })
  await openScreen(page)
  await expect(rowOf(page, NAME)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adicionar material' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})
