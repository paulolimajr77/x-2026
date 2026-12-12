// Canais (2.2b) contra o Supabase LOCAL: proteção de envio, pausa programada e limite de números.
// Clínica própria e canal inserido no banco: não precisa de WAHA.
import { expect, test, type Page } from '@playwright/test'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { confirmModal } from './helpers/confirm'
import { db } from './helpers/db'
import { DEV_PASSWORD, ensurePlatformAdmin, platformLoginWithMfa } from './helpers/platform-admin'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const PLATFORM_ID = 'e22b0000-0000-4000-8000-0000000000f1'
const PLATFORM_EMAIL = 'plataforma.canais@teste22b.local'
const CHANNEL_ID = 'e22b0000-0000-4000-8000-0000000000c1'
const CLINIC: TempMember = {
  userId: 'e22b0000-0000-4000-8000-000000000001',
  orgId: 'e22b0000-0000-4000-8000-00000000000a',
  slug: 'e2e-canais-protecao',
  orgName: 'Canais Proteção',
  email: 'canais.protecao@teste22b.local',
  password: DEV_PASSWORD,
  role: 'admin',
}

test.beforeAll(async () => {
  await createTempMember(CLINIC)
  await db(
    `insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash)
     values ($1, $2, 'whatsapp_waha', 'Recepção E2E', 'disconnected', repeat('b', 64))`,
    [CHANNEL_ID, CLINIC.orgId],
  )
})

test.afterAll(async () => {
  await removeTempMember(CLINIC)
})

async function openChannels(page: Page) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(CLINIC.email)
  await page.locator('input[type="password"]').fill(CLINIC.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('active-clinic-name')).toHaveText(CLINIC.orgName, {
    timeout: 60_000,
  })
  await page.goto('/ia/canais')
  await expect(activeRow(page)).toBeVisible({ timeout: 60_000 })
}

const activeRow = (page: Page) =>
  page.getByTestId('channel-row').filter({ hasText: 'Recepção E2E' })

const protection = async () =>
  (
    await db<{ protection: unknown }>(
      `select config->'protection' as protection from public.channels where id = $1`,
      [CHANNEL_ID],
    )
  )[0]!.protection

async function noSideScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)
}

async function openProtection(page: Page) {
  await page.getByTestId('edit-protection').click()
  await page.getByTestId('manual-settings').locator('summary').click()
}

test('proteção: alterar dois campos, voltar ao padrão e perfil Rápido avisa o risco', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openChannels(page)

  await openProtection(page)
  await page.getByTestId('protection-dailyCap').fill('40')
  await page.getByTestId('protection-maxPerHour').fill('100')
  await expect(page.getByTestId('protection-risk')).toHaveCount(0)
  await page.getByTestId('protection-save').click()
  await expect.poll(protection).toEqual({ dailyCap: 40, maxPerHour: 100 })

  await page.reload()
  await openProtection(page)
  await expect(page.getByTestId('protection-dailyCap')).toHaveValue('40')
  await page.getByTestId('protection-reset').click()
  await page.getByTestId('confirm-dialog-yes').click()
  await expect.poll(protection).toBeNull()

  // O perfil só preenche os campos: nada é gravado até guardar.
  await page.reload()
  await openProtection(page)
  await page.getByTestId('profile-fast').click()
  await expect(page.getByTestId('protection-dailyCap')).toHaveValue('150')
  await expect(page.getByTestId('protection-maxPerHour')).toHaveValue('240')
  await expect(page.getByTestId('protection-risk')).toBeVisible()
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByTestId('protection-save')).toBeVisible()
    await noSideScroll(page)
  }
  expect(await protection()).toBeNull()
})

test('pausa: agendar na hora da clínica e cancelar', async ({ page }) => {
  test.setTimeout(180_000)
  await openChannels(page)
  await page.getByTestId('schedule-pause').click()
  await page.getByTestId('pause-starts').fill('2030-06-10T09:00')
  await page.getByTestId('pause-ends').fill('2030-06-10T18:00')
  await page.getByRole('dialog').getByRole('button', { name: 'Marcar', exact: true }).click()
  const banner = page.getByTestId('pause-banner')
  await expect(banner).toBeVisible({ timeout: 60_000 })
  await expect(banner).toContainText('09:00')
  // Lisboa em junho está em UTC+1.
  const pauses = () =>
    db<{ starts: string; cancelled: boolean }>(
      `select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as starts,
              cancelled_at is not null as cancelled
         from public.channel_pauses where organization_id = $1`,
      [CLINIC.orgId],
    )
  expect(await pauses()).toEqual([{ starts: '2030-06-10 08:00', cancelled: false }])

  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    await expect(banner).toBeVisible()
    await noSideScroll(page)
  }

  await page.getByTestId('cancel-pause').click()
  await confirmModal(page).getByTestId('confirm-dialog-yes').click()
  await expect(banner).toHaveCount(0)
  expect(await pauses()).toEqual([{ starts: '2030-06-10 08:00', cancelled: true }])
})

test('limite cheio: o número desligado mostra Religar desabilitado e o motivo', async ({
  page,
}) => {
  test.setTimeout(180_000)
  // Só durante este teste: os outros contam com um canal só.
  const offId = 'e22b0000-0000-4000-8000-0000000000c2'
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, webhook_token_hash, disabled_at)
     values ($1, $2, 'whatsapp_waha', 'Antigo E2E', 'disabled', repeat('c', 64), now())`,
    [offId, CLINIC.orgId],
  )
  try {
    await openChannels(page)
    const off = page.getByTestId('channel-row').filter({ hasText: 'Antigo E2E' })
    await expect(off.getByTestId('reenable-channel')).toBeDisabled()
    await expect(off.getByTestId('reenable-blocked')).toContainText(/Limite de 1 número atingido\./)
    await expect(activeRow(page).getByTestId('reenable-channel')).toHaveCount(0)
    for (const width of [1440, 834, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(off.getByTestId('reenable-blocked')).toBeVisible()
      await noSideScroll(page)
    }
  } finally {
    await db('delete from public.channels where id = $1', [offId])
  }
})

test('limite atingido desabilita o botão e a plataforma muda o limite', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000)
  await openChannels(page)
  await expect(page.getByTestId('connect-whatsapp')).toBeDisabled()
  await expect(page.getByTestId('channel-limit')).toContainText(/O seu plano permite 1 número/)

  const context = await browser.newContext()
  const admin = await context.newPage()
  await ensurePlatformAdmin(PLATFORM_ID, PLATFORM_EMAIL)
  await platformLoginWithMfa(admin, PLATFORM_ID, PLATFORM_EMAIL)
  await admin.goto(`/admin/clinics/${CLINIC.orgId}`)
  const form = admin.getByTestId('max-channels-form')
  await form.getByRole('spinbutton').fill('3')
  // A tela da plataforma pode estar em pt-BR ou pt-PT.
  await form
    .getByRole('button', {
      name: new RegExp(`^(${ptBR.admin.detail.save}|${ptPT.admin.detail.save})$`),
    })
    .click()
  await expect
    .poll(() => db('select max_channels from public.organizations where id = $1', [CLINIC.orgId]))
    .toEqual([{ max_channels: 3 }])
  await context.close()

  // Com o limite folgado a faixa some (o botão ainda depende de haver servidor WAHA).
  await page.reload()
  await expect(activeRow(page)).toBeVisible()
  await expect(page.getByTestId('channel-limit')).toHaveCount(0)
})
