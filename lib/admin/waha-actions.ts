'use server'
// Ações da tela /admin/waha (2.2): servidores WAHA da plataforma. Toda ação começa por
// requirePlatformAdmin (MFA) e o banco confere de novo. A chave nunca volta ao navegador.
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { asPlatform } from '@/lib/admin/platform-action'
import { encryptSecret } from '@/lib/crypto/aes-gcm'
import {
  destinoConferidoDoProxy,
  verificarSaidaPeloProxy,
  transporteHttp,
  urlDoEco,
} from '@/lib/channels/proxy/saida-pelo-proxy'
import { createWahaClient, WahaError } from '@/lib/channels/waha-client'
import { logError } from '@/lib/observability/log-error'
import { loadChannelRuntime, loadWahaServerRuntime, runtimeProxy } from '@/lib/supabase/waha-admin'

export type WahaActionResult = { ok: boolean; error?: string }

const DB_ERRORS: Record<string, string> = {
  key_required: 'keyRequired',
  server_in_use: 'serverInUse',
  invalid_proxy: 'invalid_proxy',
  password_required: 'password_required',
  stale_proxy: 'stale_proxy',
  channel_not_found: 'channel_not_found',
  server_not_found: 'server_not_found',
}

const fail = (error: string): WahaActionResult => ({ ok: false, error })

function finish(error: { message: string } | null): WahaActionResult {
  if (!error) {
    revalidatePath('/admin/waha')
    return { ok: true }
  }
  const key = DB_ERRORS[error.message]
  if (!key) logError(error.message, { route: 'admin-waha' })
  return fail(key ?? 'generic')
}

const serverSchema = z.object({
  // Vazio = servidor novo.
  id: z.union([z.literal(''), z.guid()], 'generic').default(''),
  name: z.string('invalidName').trim().min(1, 'invalidName').max(80, 'invalidName'),
  baseUrl: z
    .string('invalidUrl')
    .trim()
    .max(200, 'invalidUrl')
    .regex(/^https?:\/\/\S+$/, 'invalidUrl'),
  apiKey: z
    .string()
    .trim()
    .regex(/^$|^[\x21-\x7e]{8,512}$/, 'invalidKey')
    .default(''),
  maxSessions: z.coerce.number('invalidMax').int('invalidMax').min(1, 'invalidMax').max(500, {
    error: 'invalidMax',
  }),
  enabled: z.literal('on').optional(),
  signs: z.literal('on').optional(),
})

export async function saveWahaServer(_prev: unknown, fd: FormData) {
  return asPlatform(serverSchema.safeParse(Object.fromEntries(fd)), async (data, db) => {
    // O id nasce aqui porque faz parte do contexto da cifra.
    const id = data.id || randomUUID()
    let ciphertext: string | null = null
    try {
      if (data.apiKey) {
        ciphertext = encryptSecret(data.apiKey, process.env.APP_ENCRYPTION_KEY ?? '', `waha:${id}`)
      }
    } catch {
      return fail('encryptionKey')
    }
    const { error } = await db.rpc('platform_save_waha_server', {
      p_id: id,
      p_name: data.name,
      p_base_url: data.baseUrl,
      p_ciphertext: ciphertext,
      p_last4: data.apiKey.slice(-4),
      p_max_sessions: data.maxSessions,
      p_engine: 'NOWEB',
      p_enabled: data.enabled === 'on',
      p_signs: data.signs === 'on',
    })
    return finish(error)
  })
}

const testSchema = serverSchema.pick({ id: true, baseUrl: true, apiKey: true })

/**
 * "Testar ligação". Chave digitada vai para o endereço digitado; sem ela, testa o servidor salvo
 * com o endereço e a chave GRAVADOS. A chave gravada nunca vai para endereço digitado.
 */
export async function testWahaServer(_prev: unknown, fd: FormData) {
  return asPlatform(testSchema.safeParse(Object.fromEntries(fd)), async (data) => {
    let server: { baseUrl: string; apiKey: string } | null = null
    try {
      if (data.apiKey) server = data
      else if (data.id) server = await loadWahaServerRuntime(data.id)
    } catch {
      return fail('generic')
    }
    if (!server) return fail('keyRequired')
    try {
      await createWahaClient(server).ping()
      return { ok: true }
    } catch (error) {
      const code = error instanceof WahaError ? error.code : ''
      return fail(/^waha_http_40[13]$/.test(code) ? 'keyRefused' : 'noAnswer')
    }
  })
}

export async function deleteWahaServer(serverId: string) {
  return asPlatform(z.guid('generic').safeParse(serverId), async (id, db) => {
    const { error } = await db.rpc('platform_delete_waha_server', { p_id: id })
    return finish(error)
  })
}

// Campos vazios = sem proxy. A senha só entra (cifrada no contexto do dono do proxy): nunca volta.
const proxySchema = z
  .object({
    target: z.enum(['channel', 'server'], 'generic'),
    id: z.guid('generic'),
    scheme: z.enum(['http', 'https', 'socks5'], 'invalid_proxy'),
    server: z
      .string('invalid_proxy')
      .trim()
      .max(200, 'invalid_proxy')
      .regex(/^$|^[a-z0-9]([a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$/i, 'invalid_proxy'),
    username: z
      .string('invalid_proxy')
      .trim()
      .regex(/^$|^[^\s:]{1,200}$/, 'invalid_proxy')
      .default(''),
    password: z.string('invalid_proxy').max(200, 'invalid_proxy').default(''),
    hasPassword: z.enum(['true', 'false'], 'generic').default('false'),
    /** updated_at que a tela viu; vazio = nunca salvo. */
    expected: z.string('generic').default(''),
  })
  // Senha sem utilizador seria descartada calada.
  .refine((d) => !d.password || d.username, 'invalid_proxy')

export async function saveWahaProxy(_prev: unknown, fd: FormData) {
  return asPlatform(proxySchema.safeParse(Object.fromEntries(fd)), async (data, db) => {
    let cipher: string | null = null
    try {
      if (data.password && data.server && data.username) {
        cipher = encryptSecret(
          data.password,
          process.env.APP_ENCRYPTION_KEY ?? '',
          `proxy:${data.target}:${data.id}`,
        )
      }
    } catch {
      return fail('encryptionKey')
    }
    // O gerador de tipos não marca argumento anulável: a função aceita nulo nestes dois.
    const args = {
      p_scheme: data.scheme,
      p_server: data.server,
      p_username: data.username,
      p_password_ciphertext: cipher as string,
      p_keep_password: data.password === '',
      p_expected: (data.expected || null) as string,
    }
    const { error } =
      data.target === 'channel'
        ? await db.rpc('platform_set_channel_proxy', { p_channel_id: data.id, ...args })
        : await db.rpc('platform_set_waha_default_proxy', { p_server_id: data.id, ...args })
    return finish(error)
  })
}

export type ProxyTestResult =
  { ok: true; ip: string; directIp: string; city: string | null } | { ok: false; error: string }

/**
 * "Testar saída": o IP direto contra o IP pelo proxy digitado. A senha gravada só vai para o mesmo
 * endereço e usuário; a do padrão do servidor não é lida (só a do número).
 */
export async function testWahaProxy(_prev: unknown, fd: FormData) {
  return asPlatform(
    proxySchema.safeParse(Object.fromEntries(fd)),
    async (data): Promise<ProxyTestResult> => {
      if (!data.server) return { ok: false, error: 'sem_proxy' }
      const proxy = {
        scheme: data.scheme,
        servidor: data.server,
        usuario: data.username || null,
        senha: data.username ? data.password : null,
      }
      if (data.username && !data.password && data.hasPassword === 'true') {
        let saved = null
        try {
          const row = data.target === 'channel' ? await loadChannelRuntime(data.id) : null
          saved = row ? runtimeProxy(row) : null
        } catch {
          return { ok: false, error: 'generic' }
        }
        if (
          !saved ||
          saved.scheme !== proxy.scheme ||
          saved.servidor.toLowerCase() !== proxy.servidor.toLowerCase() ||
          saved.usuario !== proxy.usuario
        ) {
          return { ok: false, error: 'password_required' }
        }
        proxy.senha = saved.senha
      }
      const addresses = await destinoConferidoDoProxy(proxy)
      if (!addresses) return { ok: false, error: 'destino_recusado' }
      const result = await verificarSaidaPeloProxy(proxy, transporteHttp, urlDoEco(), addresses)
      return result.ok
        ? { ok: true, ip: result.ip, directIp: result.ipDireto, city: result.cidade }
        : { ok: false, error: result.motivo }
    },
  )
}
