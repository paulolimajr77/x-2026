// SÓ SERVIDOR. Liga a clínica ativa (getActiveOrg) e o cliente da sessão às checagens de
// permissão e de módulo (lib/permissions/check.ts e lib/modules/check.ts).
// Importado por lib/auth/guards.ts (porta de entrada do app) e pelo layout raiz.
import 'server-only'
import { setPermissionContextResolver } from '@/lib/permissions/check'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getActiveOrg } from './active-org'

setPermissionContextResolver(async () => {
  const [db, org] = await Promise.all([createSupabaseServerClient(), getActiveOrg()])
  return { db, organizationId: org?.id ?? null }
})
