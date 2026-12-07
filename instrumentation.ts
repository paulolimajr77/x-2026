import { logError } from '@/lib/observability/log-error'

// Na subida do servidor (Node), em produção: sem AUTH_LINK_SECRET o link de troca de senha não
// tem como ser assinado (1.32-F). Melhor não subir do que mandar e-mail que não funciona.
// (A mesma regra de lib/auth/signed-link.ts, sem importar node:crypto aqui.)
export function register(): void {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production') return
  if ((process.env.AUTH_LINK_SECRET ?? '').length < 32) {
    throw new Error('AUTH_LINK_SECRET não configurado (precisa de pelo menos 32 caracteres)')
  }
}

// O Next chama isto em todo erro não tratado do servidor (páginas, ações, rotas).
// Só caminho, método e digest: nunca corpo, cabeçalhos nem cookies do pedido.
export function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath?: string },
): void {
  const digest =
    typeof err === 'object' && err !== null && 'digest' in err
      ? String((err as { digest: unknown }).digest)
      : undefined
  logError(err, { route: context.routePath ?? request.path, method: request.method, digest })
}
