import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin('./i18n/request.ts')

const nextConfig: NextConfig = {
  // impede o `next dev` de escrever no AGENTS.md do projeto
  agentRules: false,
  poweredByHeader: false,
  // A imagem do Docker liga a saída standalone (NEXT_OUTPUT=standalone). Fora dela, o build
  // local segue como sempre (no Windows a saída standalone briga com links simbólicos).
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
}

export default withNextIntl(nextConfig)
