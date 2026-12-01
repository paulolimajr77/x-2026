// SÓ SERVIDOR. Checagem de módulo comercial para páginas e rotas.
// A decisão é do BANCO: public.has_module (wrapper de app.has_module), avaliada para o
// usuário da sessão na clínica ativa. Reaproveita o resolvedor da clínica ativa de
// lib/permissions/check.ts (a tarefa 0.7 o registra). Falha fechada: qualquer dúvida nega.
import 'server-only'
import { notFound } from 'next/navigation'
import { getContext } from '@/lib/permissions/check'
import type { ModuleKey } from './catalog'

/** true só se o módulo está ligado na clínica ativa. Sem clínica ativa: false. Erro do banco: exceção. */
export async function hasModule(key: ModuleKey): Promise<boolean> {
  const { db, organizationId } = await getContext()
  if (!organizationId) return false

  const { data, error } = await db.rpc('has_module', { p_org: organizationId, p_key: key })
  if (error) {
    throw new Error(`Módulos: falha em has_module: ${error.message}`)
  }
  return data === true
}

/** Exige o módulo na clínica ativa. Sem o módulo: notFound() (a página some). */
export async function requireModule(key: ModuleKey): Promise<void> {
  if (!(await hasModule(key))) notFound()
}
