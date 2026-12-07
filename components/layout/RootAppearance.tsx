'use client'
import { useLayoutEffect } from 'react'
import type { RootAppearanceValues } from '@/lib/appearance/schema'

type Payload = RootAppearanceValues

function apply({ attributes, variables }: Payload) {
  const root = document.documentElement
  for (const [name, value] of Object.entries(attributes)) root.setAttribute(name, value)
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value)
}

function clear({ attributes, variables }: Payload) {
  const root = document.documentElement
  for (const name of Object.keys(attributes)) root.removeAttribute(name)
  for (const name of Object.keys(variables)) root.style.removeProperty(name)
}

/**
 * Põe a aparência da clínica no elemento <html> (assim painéis e menus em portal herdam), só
 * enquanto a área logada está na tela: ao sair para a entrada ou a administração, volta o padrão.
 *
 * Os valores chegam validados do servidor (lib/appearance). No primeiro carregamento o script
 * abaixo aplica tudo antes do primeiro desenho; nas navegações dentro do app, o efeito. O script
 * leva o nonce da CSP, que o layout lê do pedido (x-nonce, posto pelo proxy).
 */
export function RootAppearance({
  attributes,
  variables,
  nonce,
}: RootAppearanceValues & { nonce?: string }) {
  const payload = JSON.stringify({ attributes, variables })

  useLayoutEffect(() => {
    const values = JSON.parse(payload) as Payload
    apply(values)
    return () => clear(values)
  }, [payload])

  const script = `(function(p){var r=document.documentElement,k;for(k in p.attributes)r.setAttribute(k,p.attributes[k]);for(k in p.variables)r.style.setProperty(k,p.variables[k])})(${payload.replace(/</g, '\\u003c')})`

  return (
    <script
      data-appearance=""
      // Nonce do pedido: a CSP (1.32-B) só aceita script inline com ele.
      nonce={nonce}
      // Só o HTML do servidor executa; no navegador o React não deve tentar rodar o script.
      type={typeof window === 'undefined' ? 'text/javascript' : 'text/plain'}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  )
}
