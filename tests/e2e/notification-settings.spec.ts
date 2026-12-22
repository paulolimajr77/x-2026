// 2.4n PR B: configurações de aviso ("Neste aparelho" e "Da clínica") e som próprio, no Supabase
// LOCAL. O que a clínica grava chega à rota do aviso; outra clínica e quem não administra não mexem.
import { randomBytes, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { db } from './helpers/db'
import { createTempMember, removeTempMember, type TempMember } from './helpers/temp-member'

test.describe.configure({ mode: 'serial' })

const RUN = randomUUID().slice(0, 8)
const clinic = (name: string, role = 'admin'): TempMember => ({
  userId: randomUUID(),
  orgId: randomUUID(),
  slug: `e2e-cfgaviso-${name}-${RUN}`,
  orgName: `Config aviso ${name} ${RUN}`,
  email: `cfgaviso.${name}.${RUN}@teste24.local`,
  password: 'senha-dev-local-123',
  role,
})
const A = clinic('a')
const B = clinic('b')
const CHANNEL_A = randomUUID()
const PATH = '/configuracoes/notificacoes'
const SOUND_API = '/api/v1/settings/sounds/handoff'

// MP3 mínimo: cabeçalho ID3 vazio + um quadro MPEG (o servidor confere os bytes, não a extensão).
const MP3 = Buffer.concat([
  Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  Buffer.from([0xff, 0xfb, 0x90, 0x00]),
  Buffer.alloc(413),
])

test.beforeAll(async () => {
  await createTempMember(A)
  await createTempMember(B)
  await db(
    `insert into public.channels
       (id, organization_id, kind, name, status, external_id, webhook_token_hash, config)
     values ($1, $2, 'whatsapp_waha', 'Recepção', 'connected', $3, $4, '{}')`,
    [CHANNEL_A, A.orgId, `e2e_${CHANNEL_A.slice(0, 8)}`, randomBytes(32).toString('hex')],
  )
})

test.afterAll(async () => {
  for (const org of [A.orgId, B.orgId]) {
    for (const table of ['messages', 'conversations', 'channels']) {
      await db(`delete from public.${table} where organization_id = $1`, [org])
    }
  }
  await removeTempMember(A)
  await removeTempMember(B)
})

async function login(page: Page, who: TempMember) {
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
}

async function openSettings(page: Page) {
  await page.goto(PATH)
  await expect(page.getByTestId('notice-tab-device')).toBeVisible()
  await page.waitForLoadState('networkidle')
}

const optionsOf = async (orgId: string) =>
  (
    await db<{
      notice_lock_screen: string
      notice_channel_color: boolean
      notice_sound_path: string
    }>(
      `select notice_lock_screen, notice_channel_color, notice_sound_path
         from public.org_settings where organization_id = $1`,
      [orgId],
    )
  )[0]

/** Envia o arquivo como o navegador faria (com Origin), para a conferência de mesma origem passar. */
async function upload(page: Page, orgId: string, bytes: Buffer, name: string, type: string) {
  return page.evaluate(
    async ({ api, org, data, fileName, mime }) => {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(data)], { type: mime }), fileName)
      const res = await fetch(`${api}?org=${org}`, { method: 'POST', body: form })
      return { status: res.status, body: (await res.json().catch(() => null)) as unknown }
    },
    { api: SOUND_API, org: orgId, data: [...bytes], fileName: name, mime: type },
  )
}

test('"Neste aparelho": a escolha vale para esta pessoa e esta clínica e volta ao recarregar', async ({
  page,
}) => {
  await login(page, A)
  await openSettings(page)
  await expect(page.getByTestId('perm-state')).toBeVisible()
  await expect(page.getByTestId('push-soon')).toBeVisible()
  const box = page.getByTestId('pref-handoff-screen')
  const before = await box.getAttribute('aria-checked')
  await box.click()
  await expect(box).not.toHaveAttribute('aria-checked', before ?? '')
  const after = await box.getAttribute('aria-checked')
  await page.reload()
  await expect(page.getByTestId('pref-handoff-screen')).toHaveAttribute('aria-checked', after ?? '')
})

// A política de som do Chrome, medida num Chromium de verdade: um AudioContext criado sem gesto nasce
// 'suspended' e um resume() fora de gesto fica pendente para sempre; dentro de um clique ou tecla libera.
// O Playwright deixa a página "ativada" sozinho, então aqui a política é simulada e o código do app é o real.
const AUTOPLAY_POLICY = () => {
  const GESTURES = ['click', 'pointerup', 'mousedown', 'keydown', 'touchend']
  class PolicyAudioContext extends EventTarget {
    state = 'suspended'
    currentTime = 0
    destination = {}
    onstatechange: (() => void) | null = null
    resume() {
      const type = (window.event as Event | undefined)?.type
      if (type && GESTURES.includes(type)) {
        this.state = 'running'
        this.onstatechange?.()
      }
      return Promise.resolve()
    }
    createOscillator() {
      return {
        type: '',
        frequency: { setValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
      }
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }
    }
  }
  Object.assign(window, { AudioContext: PolicyAudioContext })
}

test('som mudo em produção: sem gesto o áudio fica bloqueado; o 1.º clique libera e o aviso chega com o som liberado', async ({
  page,
}) => {
  await page.addInitScript(AUTOPLAY_POLICY)
  await login(page, A)
  await openSettings(page)
  const state = page.getByTestId('audio-state')
  await expect(state).toHaveAttribute('data-state', 'suspended')

  // A mensagem chega SEM gesto: o aviso aparece, o som é tentado e o navegador o recusa.
  await page.waitForTimeout(2500)
  const arrive = (phone: string, name: string) =>
    db(
      `select conversation_id from public.ingest_inbound_message(
         $1, 'phone', $2, $3, $4, 'Bom dia', 'none', null, now(), false)`,
      [CHANNEL_A, phone, name, randomUUID()],
    )
  const toast = (name: string) => page.locator('[data-sonner-toast]').filter({ hasText: name })
  await arrive('+351910077002', 'Pessoa sem gesto')
  await expect(toast('Pessoa sem gesto')).toBeVisible({ timeout: 30_000 })
  await expect(state).toHaveAttribute('data-state', 'suspended')

  // Qualquer clique na casca libera, sem apertar "Ouvir"; a mensagem seguinte chega com o som liberado.
  await page.getByRole('heading', { level: 1 }).click()
  await expect(state).toHaveAttribute('data-state', 'running')
  await arrive('+351910077003', 'Pessoa com gesto')
  await expect(toast('Pessoa com gesto')).toBeVisible({ timeout: 30_000 })
  await expect(state).toHaveAttribute('data-state', 'running')
})

test('"Da clínica": "Nome e texto" pede confirmação; cancelar não grava, confirmar grava e a rota do aviso devolve', async ({
  page,
}) => {
  await login(page, A)
  await openSettings(page)
  await page.getByTestId('notice-tab-clinic').click()
  // Escolher "Nome e texto" pede confirmação; cancelar deixa como estava.
  await page.getByTestId('lock-name_and_text').click()
  await page.getByRole('button', { name: /cancel/i }).click()
  await page.getByTestId('notice-save').click()
  await expect
    .poll(async () => (await optionsOf(A.orgId))?.notice_lock_screen, { timeout: 15_000 })
    .toBe('hidden')

  await page.getByTestId('lock-name_and_text').click()
  await page.getByTestId('confirm-dialog-yes').click()
  await page.getByTestId('color-switch').click()
  await page.getByTestId('notice-save').click()
  await expect
    .poll(async () => (await optionsOf(A.orgId)).notice_lock_screen, { timeout: 15_000 })
    .toBe('name_and_text')
  expect((await optionsOf(A.orgId)).notice_channel_color).toBe(false)

  const [{ conversation_id: conversationId }] = await db<{ conversation_id: string }>(
    `select conversation_id from public.ingest_inbound_message(
       $1, 'phone', '+351910077001', 'Pessoa do teste', $2, 'Olá', 'none', null, now(), false)`,
    [CHANNEL_A, randomUUID()],
  )
  const res = await page.request.get(
    `/api/v1/conversations/${conversationId}/notice?org=${A.orgId}`,
  )
  expect(res.status()).toBe(200)
  const { data: body } = (await res.json()) as { data: { lockScreen: string; color: boolean } }
  expect(body.lockScreen).toBe('name_and_text')
  expect(body.color).toBe(false)
})

test('som próprio: arquivo falso é recusado, um MP3 de verdade é aceito e o som volta ao do sistema', async ({
  page,
}) => {
  await login(page, A)
  await openSettings(page)
  const fake = await upload(
    page,
    A.orgId,
    Buffer.from('isto não é áudio'),
    'falso.mp3',
    'audio/mpeg',
  )
  expect(fake.status).toBe(415)
  expect((await optionsOf(A.orgId)).notice_sound_path).toBeNull()

  const ok = await upload(page, A.orgId, MP3, 'som.mp3', 'audio/mpeg')
  expect(ok.status).toBe(201)
  const path = (await optionsOf(A.orgId)).notice_sound_path
  expect(path.startsWith(`${A.orgId}/`)).toBe(true)
  const got = await page.request.get(`${SOUND_API}?org=${A.orgId}`)
  expect(got.status()).toBe(200)
  expect(got.headers()['content-type']).toContain('audio/mpeg')

  await page.reload()
  await page.getByTestId('notice-tab-clinic').click()
  await page.getByTestId('sound-reset').click()
  await page.getByTestId('confirm-dialog-yes').click()
  await expect
    .poll(async () => (await optionsOf(A.orgId)).notice_sound_path, { timeout: 15_000 })
    .toBeNull()
})

test('outra clínica: não lê nem troca o som da A, e as opções da B seguem no padrão', async ({
  page,
}) => {
  await login(page, B)
  await openSettings(page)
  // A clínica da sessão é a B: pedir com o id da A é recusado (a clínica vem da sessão).
  const other = await upload(page, A.orgId, MP3, 'som.mp3', 'audio/mpeg')
  expect(other.status).toBe(409)
  const read = await page.request.get(`${SOUND_API}?org=${A.orgId}`)
  expect(read.status()).toBe(409)
  const mine = await optionsOf(B.orgId)
  expect(mine.notice_lock_screen).toBe('hidden')
  expect(mine.notice_channel_color).toBe(true)
  expect(mine.notice_sound_path).toBeNull()
})

test('sem permissão de horário da clínica: não vê a aba "Da clínica" e o servidor recusa', async ({
  page,
}) => {
  const prof = clinic('prof', 'Profissional')
  await createTempMember(prof)
  try {
    await login(page, prof)
    const res = await page.goto(PATH)
    // Quem não tem nem ver conversas nem horário não vê a tela; quem só vê conversas não vê a aba.
    if (res?.status() === 404) return
    await expect(page.getByTestId('notice-tab-clinic')).toHaveCount(0)
    const denied = await upload(page, prof.orgId, MP3, 'som.mp3', 'audio/mpeg')
    expect(denied.status).toBe(403)
  } finally {
    await removeTempMember(prof)
  }
})

test('390 px: as duas abas cabem sem rolar para o lado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, A)
  await openSettings(page)
  const width = () => page.evaluate(() => document.documentElement.scrollWidth)
  expect(await width()).toBeLessThanOrEqual(390)
  await page.getByTestId('notice-tab-clinic').click()
  await expect(page.getByTestId('notice-clinic')).toBeVisible()
  expect(await width()).toBeLessThanOrEqual(390)
})
