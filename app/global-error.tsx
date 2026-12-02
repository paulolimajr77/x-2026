'use client'

import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

// Fora do layout raiz não há provedor de i18n: o idioma vem do navegador.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const isPT = typeof navigator !== 'undefined' && navigator.language.startsWith('pt-PT')
  const t = (isPT ? ptPT : ptBR).errors
  return (
    <html lang={isPT ? 'pt-PT' : 'pt-BR'}>
      <body
        style={{ fontFamily: 'system-ui, sans-serif', textAlign: 'center', padding: '4rem 1rem' }}
      >
        <div role="alert">
          <h1>{t.unexpectedTitle}</h1>
          <p>{t.unexpectedBody}</p>
          {error.digest ? <p>{t.code.replace('{code}', error.digest)}</p> : null}
          <button type="button" onClick={reset}>
            {t.retry}
          </button>
        </div>
      </body>
    </html>
  )
}
