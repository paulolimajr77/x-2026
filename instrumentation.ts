import { logError } from '@/lib/observability/log-error'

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
