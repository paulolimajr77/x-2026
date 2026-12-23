// Lista de agentes (2.9e): a linha e "Editar" abrem o agente. Supabase LOCAL, clínica própria.
import { expect, test, type Page } from '@playwright/test'
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

const PASSWORD = 'senha-dev-local-123'
const PATH = '/ia/agentes'
const LONG = 'Recepção'.repeat(15) // 120 letras sem espaço
const A: TempMember = {
  userId: 'e29e0000-0000-4000-8000-000000000001',
  orgId: 'e29e0000-0000-4000-8000-00000000000a',
  slug: 'e2e-agentes-editar',
  orgName: 'Agentes editar',
  email: 'agentes.editar@teste29e.local',
  password: PASSWORD,
  role: 'admin',
}

let id: string

test.beforeEach(async () => {
  await createTempMember(A)
  await db(
    `insert into public.org_modules (organization_id, module_key, enabled)
     values ($1, 'ai_agent', true)`,
    [A.orgId],
  )
  const [agent] = await db<{ id: string }>(
    `insert into public.ai_agents (organization_id, name, purpose)
     values ($1, $2, 'reception') returning id`,
    [A.orgId, LONG],
  )
  id = agent!.id
  // Segundo agente: o clique numa linha não pode abrir o outro.
  await db(
    `insert into public.ai_agents (organization_id, name, purpose) values ($1, 'Zulmira', 'reception')`,
    [A.orgId],
  )
})

test.afterAll(async () => {
  await removeTempMember(A)
})

async function openList(page: Page) {
  await page.goto(PATH)
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes de IA' })).toBeVisible({
    timeout: 60_000,
  })
}

test('a linha e "Editar" abrem o agente; "Pausar" e o menu não; 390 px sem rolar de lado', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(A.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(A.orgName, { timeout: 60_000 })
  const agentUrl = new RegExp(`${PATH}/${id}$`)

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await openList(page)
    const row = page.getByRole('row').filter({ hasText: LONG })
    const menu = row.locator('button[aria-haspopup="menu"]')

    await expect(menu).toBeInViewport({ ratio: 1 })
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width}px`,
    ).toBeLessThanOrEqual(0)

    // Menu por cima do link: abre o menu, não o agente.
    await menu.click()
    const edit = page.getByRole('menuitem').first()
    await expect(edit).toHaveText('Editar')
    await expect(edit).toHaveAttribute('href', `${PATH}/${id}`)
    await expect(page).toHaveURL(new RegExp(`${PATH}$`))
    await edit.click()
    await expect(page).toHaveURL(agentUrl, { timeout: 60_000 })

    // Clique fora do nome (estado e canais) também abre o agente daquela linha.
    for (const n of [1, 4]) {
      await openList(page)
      const cell = (await row.getByRole('cell').nth(n).boundingBox())!
      await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2)
      await expect(page, `célula ${n}`).toHaveURL(agentUrl, { timeout: 60_000 })
    }
  }

  // "Pausar" (agente nunca publicado também tem o botão) confirma sem sair da lista.
  await openList(page)
  await page
    .getByRole('row')
    .filter({ hasText: LONG })
    .getByRole('button', { name: 'Pausar', exact: true })
    .click()
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${PATH}$`))
})
