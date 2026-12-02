import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendEmail, type EmailConfig } from '@/lib/email/send'

const config: EmailConfig = {
  apiKey: 're_x',
  fromEmail: 'suporte@exemplo.test',
  fromName: 'Clinic',
  replyTo: 'resp@exemplo.test',
}
const msg = { to: 'a@b.pt', subject: 'Assunto', html: '<p>oi</p>', text: 'oi' }

// Pastas temporárias criadas pelo teste em andamento.
const outboxDirs: string[] = []
function tempOutbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'outbox-'))
  outboxDirs.push(dir)
  return join(dir, 'out.jsonl')
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of outboxDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('sendEmail (resend)', () => {
  it('chama a API do Resend com chave, destinatário e remetente', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'resend')
    const fetchFake = vi.fn(
      async () => new Response(JSON.stringify({ id: 'abc' }), { status: 200 }),
    )
    const res = await sendEmail(msg, { fetch: fetchFake as unknown as typeof fetch, config })
    expect(res).toEqual({ ok: true, id: 'abc' })
    const [url, init] = fetchFake.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_x')
    const body = JSON.parse(init.body as string)
    expect(body.to).toEqual(['a@b.pt'])
    expect(body.from).toBe('Clinic <suporte@exemplo.test>')
    expect(body.reply_to).toBe('resp@exemplo.test')
    expect(body.subject).toBe('Assunto')
    expect(init.signal).toBeDefined()
  })

  it('resposta 422 vira provider_error', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'resend')
    const fetchFake = vi.fn(async () => new Response('{}', { status: 422 }))
    expect(await sendEmail(msg, { fetch: fetchFake as unknown as typeof fetch, config })).toEqual({
      ok: false,
      error: 'provider_error',
    })
  })

  it('falha de rede vira provider_error', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'resend')
    const fetchFake = vi.fn(async () => {
      throw new Error('boom')
    })
    expect(await sendEmail(msg, { fetch: fetchFake as unknown as typeof fetch, config })).toEqual({
      ok: false,
      error: 'provider_error',
    })
  })

  it('sem configuração: not_configured e não chama o fetch', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'resend')
    const fetchFake = vi.fn()
    expect(
      await sendEmail(msg, { fetch: fetchFake as unknown as typeof fetch, config: null }),
    ).toEqual({ ok: false, error: 'not_configured' })
    expect(fetchFake).not.toHaveBeenCalled()
  })

  it('destinatário inválido (ou com quebra de linha) é recusado sem chamar o fetch', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'resend')
    const fetchFake = vi.fn()
    for (const to of ['sem-arroba', 'a@b.pt\nBcc: x@y.pt', '']) {
      expect(
        await sendEmail({ ...msg, to }, { fetch: fetchFake as unknown as typeof fetch, config }),
      ).toEqual({ ok: false, error: 'invalid_recipient' })
    }
    expect(fetchFake).not.toHaveBeenCalled()
  })

  it('não registra a chave nem o destinatário em log', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'resend')
    const spies = (['log', 'error', 'warn', 'info'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    )
    const fetchFake = vi.fn(async () => new Response('{}', { status: 500 }))
    await sendEmail(msg, { fetch: fetchFake as unknown as typeof fetch, config })
    const seen = JSON.stringify(spies.flatMap((s) => s.mock.calls))
    expect(seen).not.toContain('re_x')
    expect(seen).not.toContain('a@b.pt')
    spies.forEach((s) => s.mockRestore())
  })
})

describe('sendEmail (log)', () => {
  it('acrescenta a mensagem no arquivo de saída e não chama o fetch', async () => {
    const file = tempOutbox()
    vi.stubEnv('EMAIL_TRANSPORT', 'log')
    vi.stubEnv('EMAIL_OUTBOX_FILE', file)
    vi.stubEnv('NODE_ENV', 'test')
    const fetchFake = vi.fn()
    const res = await sendEmail(msg, { fetch: fetchFake as unknown as typeof fetch, config: null })
    expect(res.ok).toBe(true)
    expect(fetchFake).not.toHaveBeenCalled()
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0])).toMatchObject({ to: 'a@b.pt', subject: 'Assunto' })
  })

  it('lança erro em produção sem a flag', async () => {
    vi.stubEnv('EMAIL_TRANSPORT', 'log')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('EMAIL_ALLOW_LOG_IN_PRODUCTION', '')
    await expect(sendEmail(msg, { config })).rejects.toThrow()
  })

  it('produção com a flag explícita funciona', async () => {
    const file = tempOutbox()
    vi.stubEnv('EMAIL_TRANSPORT', 'log')
    vi.stubEnv('EMAIL_OUTBOX_FILE', file)
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('EMAIL_ALLOW_LOG_IN_PRODUCTION', '1')
    expect((await sendEmail(msg, { config })).ok).toBe(true)
  })
})
