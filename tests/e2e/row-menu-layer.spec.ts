// Menu "…" das linhas de tabela (RowMenu) tem de abrir POR CIMA das linhas de baixo: acima de
// 700 px a célula "data-actions" é sticky com fundo e, sem camada própria, pinta por cima do menu.
// Clínica própria (apagada no fim): nenhuma pessoa do seed muda.
import { expect, test, type Page } from '@playwright/test'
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
  userId: 'e1a10000-0000-4000-8000-000000000001',
  orgId: 'e1a10000-0000-4000-8000-00000000000a',
  slug: 'e2e-menu-camada',
  orgName: 'Clínica do Menu em Camada',
  email: 'dona.menu@teste1a.local',
  password: PASSWORD,
  role: 'admin',
}
const STAFF_A = {
  userId: 'e1a10000-0000-4000-8000-000000000002',
  orgId: OWNER.orgId,
  email: 'ana.menu@teste1a.local',
  password: PASSWORD,
  role: 'Profissional',
  fullName: 'Ana Menu',
}
const STAFF_B = {
  ...STAFF_A,
  userId: 'e1a10000-0000-4000-8000-000000000003',
  email: 'bia.menu@teste1a.local',
  fullName: 'Bia Menu',
}

test.beforeAll(async () => {
  await createTempMember(OWNER)
  await db('update public.organizations set max_users = 20 where id = $1', [OWNER.orgId])
  await addTempPerson(STAFF_A)
  await addTempPerson(STAFF_B)
})
test.afterAll(async () => {
  await removeTempMember(OWNER)
  await removeTempMember(STAFF_A)
  await removeTempMember(STAFF_B)
})

async function login(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(OWNER.email)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toBeVisible({ timeout: 30_000 })
}

// Ativas: menu de 1 item (Inativar). Convidadas: 2 itens (Reenviar, Cancelar), o caso que sobra na linha de baixo.
for (const status of ['active', 'invited']) {
  test(`Equipa (${status}): o menu "…" da 1.ª linha aparece por cima da linha de baixo e o 1.º item abre`, async ({
    page,
  }) => {
    await db(
      'update public.memberships set status = $1 where organization_id = $2 and user_id in ($3, $4)',
      [status, OWNER.orgId, STAFF_A.userId, STAFF_B.userId],
    )
    await page.setViewportSize({ width: 1280, height: 900 })
    await login(page)
    await page.goto('/configuracoes/equipe')
    // Linhas com "…" (a própria pessoa não tem): a 1.ª sempre tem outra linha abaixo.
    const rows = page
      .locator(`[data-testid="team-row"][data-status="${status}"]`)
      .filter({ has: page.getByTestId('team-menu') })
    await expect(rows).toHaveCount(2)
    await rows.first().getByTestId('team-menu').click()

    const menu = page.locator('[role="menu"]')
    const items = menu.locator('[role="menuitem"]')
    await expect(items.first()).toBeVisible()
    await page.waitForTimeout(500) // fim da animação de abrir

    // O defeito é só de pintura (elementFromPoint não o vê): a célula da linha de baixo pinta por
    // cima do lado direito do menu. Os itens têm texto só à esquerda; qualquer pixel escuro no
    // terço direito do menu é o botão da outra linha aparecendo por cima.
    const png = (await menu.screenshot()).toString('base64')
    const dark = await page.evaluate(async (b64) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + b64
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const x0 = Math.floor(img.width * 0.65)
      const { data } = ctx.getImageData(x0, 4, img.width - x0 - 4, img.height - 8)
      let n = 0
      for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 360) n++
      return n
    }, png)
    expect(dark, 'pixels escuros de outra linha dentro do menu').toBe(0)

    // O 1.º item abre a janela de confirmação; Cancelar fecha sem gravar.
    await items.first().click()
    const confirm = page.locator('[role="dialog"][data-confirm]')
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await expect(confirm).toHaveCount(0)
  })
}
