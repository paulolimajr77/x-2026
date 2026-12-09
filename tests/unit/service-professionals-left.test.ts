// 1.36-g (teste que faltou na 1.10d): no passo "Profissionais" do serviço, quem saiu da equipe e
// ainda está marcado aparece com a marca "saiu da equipe" (para poder ser tirado); quem saiu e não
// está marcado não aparece.
import { NextIntlClientProvider } from 'next-intl'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProfessionalsStep } from '@/components/settings/services/ProfessionalsStep'
import { emptyDraft } from '@/lib/services/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const render = (locale: 'pt-BR' | 'pt-PT', marked: string[]) => {
  const props: ComponentProps<typeof ProfessionalsStep> = {
    draft: {
      ...emptyDraft(locale === 'pt-PT' ? 'PT' : 'BR'),
      professionals: marked.map((userId) => ({ userId })),
    },
    patch: () => {},
    error: null,
    professionals: [
      { id: 'ana', name: 'Ana Costa', left: false },
      { id: 'rui', name: 'Rui Lima', left: true },
      { id: 'eva', name: 'Eva Reis', left: true },
    ],
    currency: locale === 'pt-PT' ? 'EUR' : 'BRL',
    locale,
  }
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      {
        locale,
        messages: locale === 'pt-PT' ? ptPT : ptBR,
        timeZone: locale === 'pt-PT' ? 'Europe/Lisbon' : 'America/Sao_Paulo',
      } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(ProfessionalsStep, props),
    ),
  )
}

describe('passo "Profissionais": quem saiu da equipe (1.36-g)', () => {
  it('pt-BR: marcado e fora da equipe aparece com "(saiu da equipe)"', () => {
    const html = render('pt-BR', ['rui'])
    expect(html).toContain('Rui Lima (saiu da equipe)')
    expect(html).toContain('data-testid="service-professional-rui"')
  })

  it('pt-PT: a marca vem na grafia de Portugal', () => {
    expect(render('pt-PT', ['rui'])).toContain('Rui Lima (saiu da equipa)')
  })

  it('quem saiu e não está marcado não aparece; quem está na equipe aparece sem marca', () => {
    const html = render('pt-BR', ['rui'])
    expect(html).not.toContain('Eva Reis')
    expect(html).not.toContain('service-professional-eva')
    expect(html).toContain('Ana Costa')
    expect(html).not.toContain('Ana Costa (saiu')
  })
})
