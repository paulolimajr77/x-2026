// SÓ SERVIDOR. Checagem de permissão para páginas e rotas.
//
// A decisão é sempre do BANCO: public.my_permissions (a mesma regra de has_permission /
// permission_scope / permission_level), avaliada para o usuário da sessão (auth.uid()) na
// clínica ativa. A RLS aplica a mesma regra; isto aqui só evita mostrar
// tela ou rodar rota que o banco recusaria.
import 'server-only'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { PERMISSIONS, type PermissionKey, type PermissionScope } from './catalog'

/** Cliente mínimo do banco (o SupabaseClient com a sessão do usuário serve). */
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

// Registrado por lib/tenancy/bootstrap.ts (getActiveOrg + cliente da sessão). O app importa
// as checagens de lib/auth/guards.ts, que carrega o bootstrap antes.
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

export type PermissionGrant = { scope: PermissionScope; level: string | null }

/**
 * Todas as permissões do usuário da sessão na clínica ativa, numa consulta só
 * (public.my_permissions, mesma regra de has_permission / permission_scope / permission_level).
 * Memorizada por requisição (cache do React): o menu e as páginas de uma mesma requisição
 * dividem uma chamada ao banco. Sem clínica ativa: mapa vazio (nega). Erro do banco: exceção.
 * Chave que o app não conhece (banco mais novo) é ignorada.
 */
export const getMyPermissions = cache(
  async (): Promise<ReadonlyMap<PermissionKey, PermissionGrant>> => {
    const { db, organizationId } = await getContext()
    const grants = new Map<PermissionKey, PermissionGrant>()
    if (!organizationId) return grants

    const { data, error } = await db.rpc('my_permissions', { p_org: organizationId })
    if (error) {
      throw new Error(`Permissões: falha em my_permissions: ${error.message}`)
    }
    if (!Array.isArray(data)) {
      throw new Error('Permissões: resposta inesperada de my_permissions')
    }
    for (const row of data as Array<Record<string, unknown>>) {
      const key = row.permission_key
      if (typeof key !== 'string' || !(key in PERMISSIONS)) continue
      const { scope, level } = row
      if (scope !== 'own' && scope !== 'team') {
        throw new Error(`Permissões: alcance inesperado para ${key}: ${String(scope)}`)
      }
      const levels: readonly string[] | null = PERMISSIONS[key as PermissionKey].levels
      if (level !== null && level !== undefined) {
        if (typeof level !== 'string' || !levels?.includes(level)) {
          throw new Error(`Permissões: nível inesperado para ${key}: ${String(level)}`)
        }
      }
      grants.set(key as PermissionKey, { scope, level: (level as string | null) ?? null })
    }
    return grants
  },
)

export type PermissionCheck =
  { allowed: true; scope: PermissionScope } | { allowed: false; scope: null }

/**
 * Consulta a permissão na clínica ativa. Sem clínica ativa = negado. Erro do banco = exceção.
 * Lê do mapa de getMyPermissions (uma consulta por requisição, qualquer que seja o número
 * de checagens).
 */
export async function checkPermission(key: PermissionKey): Promise<PermissionCheck> {
  const grant = (await getMyPermissions()).get(key)
  return grant ? { allowed: true, scope: grant.scope } : { allowed: false, scope: null }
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
  if (!PERMISSIONS[key].levels) throw new Error(`Permissões: ${key} não tem níveis`)
  return (await getMyPermissions()).get(key)?.level ?? 'none'
}
