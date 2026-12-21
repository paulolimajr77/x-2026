import { describe, expect, it } from 'vitest'
import ptPT from '@/messages/pt-PT.json'
import {
  aiBudgetEmail,
  aiAutomaticInterlocutorEmail,
  aiNoCreditEmail,
  aiReplyCapEmail,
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

describe('aviso de cota da IA', () => {
  const input = { locale: 'pt-BR' as const, clinicName: 'Clínica X', used: 'US$ 0,81' }
  const mail = (percent: number) => aiBudgetEmail({ ...input, percent, total: 'US$ 1,00' })

  it('aos 80% diz a percentagem; aos 100% não afirma que tudo foi gasto', () => {
    expect(mail(80).text).toContain('80%')
    expect(mail(100).text).toContain('acabou')
    expect(mail(100).text).not.toContain('100%')
  })
})

describe('aviso de provedor sem saldo', () => {
  it.each(['pt-BR', 'pt-PT'] as const)(
    '%s: chave própria pede recarga; a incluída, suporte',
    (locale) => {
      const own = aiNoCreditEmail({ locale, clinicName: 'X', source: 'own', name: 'Principal' })
      const included = aiNoCreditEmail({ locale, clinicName: 'X', source: 'included', name: null })
      expect(own.text).toContain('Principal')
      expect(own.text).toContain('6 horas')
      expect(included.text).toContain('suporte')
      expect(own.text + included.text).not.toMatch(/\{\w+\}/)
    },
  )
})

describe('aviso de IA pausada pelas travas (2.13)', () => {
  it.each(['pt-BR', 'pt-PT'] as const)(
    '%s: diz o tempo da pausa e não leva dado do paciente',
    (locale) => {
      const cap = aiReplyCapEmail({ locale, clinicName: 'Clínica Aurora', minutes: 60 })
      const robot = aiAutomaticInterlocutorEmail({
        locale,
        clinicName: 'Clínica Aurora',
        minutes: 45,
      })
      expect(cap.text).toContain('60')
      expect(robot.text).toContain('45')
      expect(cap.subject).toContain('Clínica Aurora')
      expect(cap.text + robot.text + cap.html + robot.html).not.toMatch(/\{\w+\}/)
    },
  )
})
