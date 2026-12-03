// SÓ SERVIDOR. Dados que a casca mostra sobre a clínica ativa e a pessoa logada.
//
// A clínica vem sempre de getActiveOrg() (nunca de formulário ou URL) e a pessoa, da sessão.
// Lido com o cliente da sessão: a RLS confere de novo.
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logError } from '@/lib/observability/log-error'

type Db = Pick<SupabaseClient, 'from'>
type OneOrMany<T> = T | T[] | null

/**
 * O que a casca mostra aqui é só enfeite: se a leitura falhar, registra (sem dado pessoal) e a
 * área logada continua. Sessão e clínica ativa não passam por aqui: quem redireciona são
 * getSessionUser e getActiveOrg, antes.
 */
async function orFallback<T>(orgId: string, fallback: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    logError(error, { route: '(app)/layout', orgId })
    return fallback
  }
}

/**
 * Nome do perfil do PRÓPRIO vínculo ativo na clínica. Os filtros por clínica e por pessoa são
 * obrigatórios: a RLS de memberships também mostra os vínculos dos colegas e os de outras
 * clínicas da mesma pessoa.
 */
export function loadMyRoleName(db: Db, orgId: string, userId: string): Promise<string> {
  return orFallback(orgId, '', async () => {
    const { data, error } = await db
      .from('memberships')
      .select('roles(name)')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle()
    if (error) throw new Error(`Casca: falha ao ler o perfil: ${error.message}`)
    const roles = (data as unknown as { roles: OneOrMany<{ name: string }> } | null)?.roles
    return (Array.isArray(roles) ? roles[0]?.name : roles?.name) ?? ''
  })
}

/**
 * Nome que a própria pessoa escolheu em Meu perfil: o preferido, senão o completo (null sem
 * perfil). `orgId` só identifica a falha no registro de erros.
 */
export function loadMyProfileName(db: Db, orgId: string, userId: string): Promise<string | null> {
  return orFallback<string | null>(orgId, null, async () => {
    const { data, error } = await db
      .from('user_profiles')
      .select('preferred_name, full_name')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new Error(`Casca: falha ao ler o nome: ${error.message}`)
    const row = data as { preferred_name: string | null; full_name: string | null } | null
    return row?.preferred_name?.trim() || row?.full_name?.trim() || null
  })
}

/** Cidade cadastrada em Dados da clínica (null enquanto não preenchida). */
export function loadClinicCity(db: Db, orgId: string): Promise<string | null> {
  return orFallback<string | null>(orgId, null, async () => {
    const { data, error } = await db
      .from('clinic_profiles')
      .select('city')
      .eq('organization_id', orgId)
      .maybeSingle()
    if (error) throw new Error(`Casca: falha ao ler a cidade: ${error.message}`)
    return (data as { city: string | null } | null)?.city?.trim() || null
  })
}
