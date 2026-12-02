import { describe, expect, it } from 'vitest'
import ptPT from '@/messages/pt-PT.json'
import {
  inviteEmail,
  resetPasswordEmail,
  testEmail,
  addedToClinicEmail,
} from '@/lib/email/templates'

describe('templates de e-mail', () => {
  it('escapa o nome da clínica no HTML', () => {
    const out = inviteEmail({
      locale: 'pt-BR',
      clinicName: '<b>X</b>',
      actionUrl: 'https://app.test/auth/accept?token_hash=abc&type=invite',
    })
    expect(out.html).toContain('&lt;b&gt;X&lt;/b&gt;')
    expect(out.html).not.toContain('<b>X</b>')
  })

  it('o texto puro contém o link; o HTML tem o link com & escapado', () => {
    const url = 'https://app.test/auth/accept?token_hash=abc&type=recovery'
    const out = resetPasswordEmail({ locale: 'pt-BR', actionUrl: url })
    expect(out.text).toContain(url)
    expect(out.html).toContain('token_hash=abc&amp;type=recovery')
  })

  it('o assunto em pt-PT vem de messages/pt-PT.json', () => {
    const out = inviteEmail({ locale: 'pt-PT', clinicName: 'GO4', actionUrl: 'https://a.test/x' })
    expect(out.subject).toBe(ptPT.emails.invite.subject.replace('{clinicName}', 'GO4'))
  })

  it('mensagem pessoal é escapada e aparece no texto', () => {
    const out = addedToClinicEmail({
      locale: 'pt-BR',
      clinicName: 'Clínica',
      actionUrl: 'https://a.test/x',
      personalMessage: '<script>alert(1)</script>',
    })
    expect(out.html).not.toContain('<script>')
    expect(out.text).toContain('<script>alert(1)</script>')
  })

  it('e-mail de teste não precisa de link', () => {
    const out = testEmail({ locale: 'pt-BR' })
    expect(out.subject.length).toBeGreaterThan(0)
    expect(out.text.length).toBeGreaterThan(0)
  })
})
