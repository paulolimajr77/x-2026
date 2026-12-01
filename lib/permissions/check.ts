// SÓ SERVIDOR. Checagem de permissão para páginas e rotas.
// (Quando o pacote `server-only` entrar no projeto, troque este comentário por `import 'server-only'`.)
//
// A decisão é sempre do BANCO: public.has_permission / public.permission_scope /
// public.permission_level (wrappers de app.*), avaliadas para o usuário da sessão
// (auth.uid()) na clínica ativa. A RLS aplica a mesma regra; isto aqui só evita mostrar
// tela ou rodar rota que o banco recusaria.
import { notFound } from 'next/navigation'
import { PERMISSIONS, type PermissionKey, type PermissionScope } from './catalog'

/** Cliente mínimo do banco (o supabase-js ainda não está instalado; o client dele serve). */
export type PermissionRpcClient = {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

export type PermissionContext = {
  /** Cliente com a sessão do usuário (nunca service_role: a avaliação usa auth.uid()). */
  db: PermissionRpcClient
  /** Clínica ativa da sessão; null = nenhuma clínica ativa (nega). */
  organizationId: string | null
}

export type PermissionContextResolver = () => Promise<PermissionContext>

// TODO(0.7): a tarefa 0.7 cria getActiveOrg() e o cliente do Supabase com a sessão; ela
// registra aqui o resolvedor (setPermissionContextResolver) na inicialização do servidor.
let resolveContext: PermissionContextResolver | null = null

/** Registra (ou limpa, com null) de onde vêm o cliente da sessão e a clínica ativa. */
export function setPermissionContextResolver(resolver: PermissionContextResolver | null): void {
  resolveContext = resolver
}

/** Cliente da sessão e clínica ativa (também usado por lib/modules/check.ts). */
export async function getContext(): Promise<PermissionContext> {
  if (!resolveContext) {
    throw new Error('Permissões: resolvedor da clínica ativa não configurado (tarefa 0.7)')
  }
  return resolveContext()
}

async function callRpc(db: PermissionRpcClient, fn: string, orgId: string, key: PermissionKey) {
  const { data, error } = await db.rpc(fn, { p_org: orgId, p_key: key })
  if (error) {
    throw new Error(`Permissões: falha em ${fn}: ${error.message}`)
  }
  return data
}

export type PermissionCheck =
  { allowed: true; scope: PermissionScope } | { allowed: false; scope: null }

/**
 * Consulta a permissão na clínica ativa. Sem clínica ativa = negado. Erro do banco = exceção.
 * Uma consulta só: permission_scope é null exatamente quando has_permission é false.
 */
export async function checkPermission(key: PermissionKey): Promise<PermissionCheck> {
  const { db, organizationId } = await getContext()
  if (!organizationId) return { allowed: false, scope: null }

  const scope = await callRpc(db, 'permission_scope', organizationId, key)
  if (scope === null) return { allowed: false, scope: null }
  if (scope !== 'own' && scope !== 'team') {
    throw new Error(`Permissões: alcance inesperado para ${key}: ${String(scope)}`)
  }
  return { allowed: true, scope }
}

/** Negado numa rota: vira resposta 403. */
export class PermissionDeniedError extends Error {
  readonly status = 403
  constructor(readonly key: PermissionKey) {
    super(`Sem permissão: ${key}`)
    this.name = 'PermissionDeniedError'
  }
  toResponse(): Response {
    return Response.json({ error: 'forbidden' }, { status: 403 })
  }
}

export type RequirePermissionOptions = {
  /**
   * 'notFound' (padrão, páginas): chama notFound() e a página some como se não existisse.
   * 'forbidden' (rotas): lança PermissionDeniedError; a rota devolve err.toResponse() (403).
   */
  onDenied?: 'notFound' | 'forbidden'
}

/**
 * Exige a permissão na clínica ativa e devolve o alcance ('own' | 'team').
 * Em página, sem permissão: notFound(). Em rota ({ onDenied: 'forbidden' }): 403.
 */
export async function requirePermission(
  key: PermissionKey,
  options: RequirePermissionOptions = {},
): Promise<{ scope: PermissionScope | null }> {
  const result = await checkPermission(key)
  if (!result.allowed) {
    if (options.onDenied === 'forbidden') throw new PermissionDeniedError(key)
    notFound()
  }
  return { scope: result.scope }
}

/**
 * Nível de uma permissão com níveis (ex.: agenda.change_status: none | via_record | free)
 * na clínica ativa. Sem permissão ou sem clínica ativa: 'none'.
 */
export async function getPermissionLevel(key: PermissionKey): Promise<string> {
  const levels = PERMISSIONS[key].levels
  if (!levels) throw new Error(`Permissões: ${key} não tem níveis`)
  const { db, organizationId } = await getContext()
  if (!organizationId) return 'none'

  const level = await callRpc(db, 'permission_level', organizationId, key)
  if (level === null) return 'none'
  if (typeof level !== 'string' || !(levels as readonly string[]).includes(level)) {
    throw new Error(`Permissões: nível inesperado para ${key}: ${String(level)}`)
  }
  return level
}
