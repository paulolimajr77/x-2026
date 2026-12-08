// SÓ SERVIDOR. Aparência da clínica ativa, para a casca. A clínica vem de getActiveOrg() (nunca
// de formulário ou URL) e a leitura é a da sessão: a RLS confere de novo.
import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { logError } from '@/lib/observability/log-error'
import { DEFAULT_APPEARANCE, parseAppearance, type Appearance } from './schema'

export const APPEARANCE_COLUMNS = 'theme, accent, font_size, border_width, radius'

/**
 * A aparência é só enfeite: se a leitura falhar, registra (sem dado pessoal) e a área logada
 * continua com o padrão.
 */
export async function loadAppearance(
  db: Pick<AppSupabaseClient, 'from'>,
  orgId: string,
): Promise<Appearance> {
  try {
    const { data, error } = await db
      .from('clinic_appearance')
      .select(APPEARANCE_COLUMNS)
      .eq('organization_id', orgId)
      .maybeSingle()
    if (error) throw new Error(`Aparência: falha ao ler: ${error.message}`)
    return parseAppearance(data)
  } catch (error) {
    logError(error, { route: '(app)/layout', orgId })
    return { ...DEFAULT_APPEARANCE }
  }
}
