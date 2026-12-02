// SÓ SERVIDOR. Porta de entrada do app para checar permissão e módulo na clínica ativa.
// Importar daqui (e não de lib/permissions/check ou lib/modules/check) garante que o
// resolvedor da clínica ativa já está registrado. O ESLint barra o import direto em app/.
import 'server-only'
import '@/lib/tenancy/bootstrap'

export {
  PermissionDeniedError,
  checkPermission,
  getMyPermissions,
  getPermissionLevel,
  requirePermission,
} from '@/lib/permissions/check'
export { hasModule, requireModule } from '@/lib/modules/check'
export { getActiveOrg, getUserOrgs, type ActiveOrg } from '@/lib/tenancy/active-org'
