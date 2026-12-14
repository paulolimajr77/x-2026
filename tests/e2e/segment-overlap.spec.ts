// Grupos segmentados (ToggleGroup variant="segment"): as opções não podem ficar uma por cima da
// outra nem com o texto vazando da própria caixa, do computador ao celular. Clínica própria
// (apagada no fim): nenhuma pessoa do seed muda.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { db } from './helpers/db'
import {
  addTempPerson,
  createTempMember,
  removeTempMember,
  type TempMember,
} from './helpers/temp-member'

// Os dois testes usam o mesmo ID fixo: em paralelo, um apaga o dado do outro.
test.describe.configure({ mode: 'serial' })

const PASSWORD = 'senha-dev-local-123'
const OWNER: TempMember = {
  userId: 'e1a20000-0000-4000-8000-000000000001',
  orgId: 'e1a20000-0000-4000-8000-00000000000a',
  slug: 'e2e-segmentos',
  orgName: 'Clínica dos Segmentos',
  email: 'dona.segmentos@teste1a.local',
  password: PASSWORD,
  role: 'admin',
}
const STAFF = {
  userId: 'e1a20000-0000-4000-8000-000000000002',
  orgId: OWNER.orgId,
  email: 'ana.segmentos@teste1a.local',
  password: PASSWORD,
  role: 'Profissional',
  fullName: 'Ana Segmentos',
}
const WIDTHS = [1920, 834, 440, 390]
let recepcaoId = ''

test.beforeAll(async () => {
  await createTempMember(OWNER)
  await db('update public.organizations set max_users = 20 where id = $1', [OWNER.orgId])
  await addTempPerson(STAFF)
  const [{ id }] = await db<{ id: string }>(
    `insert into public.roles (organization_id, name) values ($1, 'Recepção') returning id`,
    [OWNER.orgId],
  )
  recepcaoId = id
})
test.afterAll(async () => {
  await removeTempMember(OWNER)
  await removeTempMember(STAFF)
})

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(OWNER.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

/** Cada grupo segmentado dentro de `scope`: opções sem cruzar retângulos e com o texto dentro. */
async function expectSegmentsClean(scope: Locator, label: string) {
  const groups = scope.locator('[data-slot="toggle-group"][data-variant="segment"]')
  expect(await groups.count(), `${label}: nenhum grupo segmentado achado`).toBeGreaterThan(0)
  for (let g = 0; g < (await groups.count()); g++) {
    const items = groups.nth(g).locator('[data-slot="toggle-group-item"]')
    const n = await items.count()
    expect(n).toBeGreaterThan(1)
    // Medidas num instante só (o painel desliza ao abrir: medir item a item dava cruzamento falso).
    await expect(items.last()).toBeVisible()
    await groups.nth(g).evaluate(() => new Promise((r) => setTimeout(r, 600)))
    const boxes = await items.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          text: el.textContent,
          sw: el.scrollWidth,
          cw: el.clientWidth,
        }
      }),
    )
    for (const cut of boxes)
      expect(cut.sw, `${label}: texto "${cut.text}" maior que a opção`).toBeLessThanOrEqual(cut.cw)
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const overlaps =
          a.x < b.x + b.width - 1 &&
          b.x < a.x + a.width - 1 &&
          a.y < b.y + b.height - 1 &&
          b.y < a.y + a.height - 1
        expect(overlaps, `${label}: "${a.text}" encavala "${b.text}"`).toBe(false)
      }
  }
}

for (const width of WIDTHS) {
  test(`${width}px: "Para quem é" do perfil Recepção sem opções encavaladas`, async ({ page }) => {
    await login(page) // com a tela larga: o nome da clínica some no celular
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/configuracoes/perfis/${recepcaoId}`)
    await expectSegmentsClean(page.getByTestId('role-audience').locator('..'), `perfil ${width}px`)
  })

  test(`${width}px: tipo de colaborador no convite e no Editar pessoa sem opções encavaladas`, async ({
    page,
  }) => {
    await login(page) // com a tela larga: o nome da clínica some no celular
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/configuracoes/equipe')
    await page.getByTestId('team-invite').click()
    const panel = page.getByTestId('side-panel')
    await expectSegmentsClean(panel, `convite ${width}px`)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    await page
      .getByTestId('team-row')
      .filter({ hasText: STAFF.email })
      .getByTestId('team-edit')
      .click()
    await expectSegmentsClean(page.getByTestId('side-panel'), `editar pessoa ${width}px`)
  })
}
