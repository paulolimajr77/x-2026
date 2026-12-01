import type messages from '../messages/pt-BR.json'

// chaves de tradução erradas passam a ser erro de tipo
declare module 'next-intl' {
  interface AppConfig {
    Locale: 'pt-BR' | 'pt-PT'
    Messages: typeof messages
  }
}
