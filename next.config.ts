import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin('./i18n/request.ts')

const nextConfig: NextConfig = {
  // impede o `next dev` de escrever no AGENTS.md do projeto
  agentRules: false,
  poweredByHeader: false,
}

export default withNextIntl(nextConfig)
