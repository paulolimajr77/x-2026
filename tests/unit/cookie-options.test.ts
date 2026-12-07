// 1.32-A: cookie de sessão com HttpOnly, Secure (fora de http://localhost), SameSite=Lax,
// caminho / e 7 dias (o mesmo prazo de "sessão expira após 7 dias sem uso", desenho §44).
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SESSION_COOKIE_MAX_AGE,
  sessionCookieOptions,
  withSessionCookieOptions,
} from '@/lib/supabase/cookie-options'

describe('opções do cookie de sessão', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('as cinco opções no site publicado', () => {
    expect(sessionCookieOptions('https://clinicai.exemplo.com')).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 604800,
    })
    expect(SESSION_COOKIE_MAX_AGE).toBe(7 * 24 * 60 * 60)
  })

  it('secure só fica falso em http://localhost', () => {
    expect(sessionCookieOptions('http://localhost:3100').secure).toBe(false)
    expect(sessionCookieOptions('http://127.0.0.1:3000').secure).toBe(false)
    expect(sessionCookieOptions('http://clinica.exemplo.com').secure).toBe(true)
    expect(sessionCookieOptions('https://localhost:3000').secure).toBe(true)
  })

  it('sem endereço configurado, fica seguro', () => {
    expect(sessionCookieOptions(undefined).secure).toBe(true)
    expect(sessionCookieOptions('lixo').secure).toBe(true)
  })

  it('lê o endereço do site do ambiente', () => {
    vi.stubEnv('SITE_URL', 'http://localhost:3100')
    expect(sessionCookieOptions().secure).toBe(false)
    vi.stubEnv('SITE_URL', 'https://clinicai.exemplo.com')
    expect(sessionCookieOptions().secure).toBe(true)
  })

  it('httpOnly é sempre verdadeiro', () => {
    for (const url of ['http://localhost:3000', 'https://x.com', undefined]) {
      expect(sessionCookieOptions(url).httpOnly).toBe(true)
    }
  })

  // O @supabase/ssr 0.12 põe maxAge de 400 dias por cima do cookieOptions: quem grava o cookie
  // (setAll) regrava as opções.
  it('na gravação, troca os 400 dias da biblioteca por 7 e liga o HttpOnly', () => {
    const out = withSessionCookieOptions(
      { maxAge: 400 * 24 * 60 * 60, httpOnly: false, sameSite: 'lax', path: '/' },
      'https://x.com',
    )
    expect(out).toEqual(sessionCookieOptions('https://x.com'))
  })

  it('na gravação, apagar o cookie (maxAge 0) continua apagando', () => {
    const out = withSessionCookieOptions({ maxAge: 0 }, 'https://x.com')
    expect(out.maxAge).toBe(0)
    expect(out.httpOnly).toBe(true)
  })

  it('sem opções da biblioteca, vale o padrão seguro', () => {
    expect(withSessionCookieOptions(undefined, 'https://x.com')).toEqual(
      sessionCookieOptions('https://x.com'),
    )
  })
})
