import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'
import { PERMISSIONS_POLICY } from './lib/security/headers'

const withNextIntl = createNextIntlPlugin('./i18n/request.ts')

const nextConfig: NextConfig = {
  // impede o `next dev` de escrever no AGENTS.md do projeto
  agentRules: false,
  poweredByHeader: false,
  // A planilha de pacientes (até 5 MB) vai inteira numa Server Action; o padrão é 1 MB.
  // O arquivo de um material (até 20 MB + 1 MB do multipart, 2.12c) passa pelo proxy: o padrão do
  // proxy é 10 MB e corta o corpo em silêncio, o que quebraria o arquivo no meio.
  experimental: { serverActions: { bodySizeLimit: '6mb' }, proxyClientMaxBodySize: '22mb' },
  async headers() {
    // O link do e-mail traz o token na URL: a página intermediária não manda a URL como Referer.
    return [
      // Câmera, localização, pagamento e USB fechados; microfone só para o próprio site (1.32-B).
      { source: '/:path*', headers: [{ key: 'Permissions-Policy', value: PERMISSIONS_POLICY }] },
      {
        source: '/auth/accept',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      // Página pública do cadastro pelo paciente (1.12): o token está no endereço.
      {
        source: '/c/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ]
  },
  // A imagem do Docker liga a saída standalone (NEXT_OUTPUT=standalone). Fora dela, o build
  // local segue como sempre (no Windows a saída standalone briga com links simbólicos).
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
}

export default withNextIntl(nextConfig)
