// SÓ SERVIDOR. Só o Administrador(a) da clínica cria, altera e exclui perfis (decisão do dono).
// Quem decide é o banco (public.is_clinic_admin, para o usuário da sessão), que aplica a mesma
// regra nas funções e nas políticas; aqui evita mostrar tela ou tentar gravação recusada.
import 'server-only'
import type { PermissionRpcClient } from '@/lib/permissions/check'

export async function isClinicAdmin(db: PermissionRpcClient, orgId: string): Promise<boolean> {
  const { data, error } = await db.rpc('is_clinic_admin', { p_org: orgId })
  if (error) throw new Error(`Perfis: falha em is_clinic_admin: ${error.message}`)
  return data === true
}
