import 'server-only'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { PrintClinic } from '@/components/print/print-layout'

/** Dados da clínica para o cabeçalho da folha (o perfil é legível por todo membro). */
export async function readPrintClinic(
  db: AppSupabaseClient,
  org: { id: string; name: string },
): Promise<PrintClinic> {
  const { data } = await db
    .from('clinic_profiles')
    .select('trade_name, legal_name, tax_id, street, street_number, district, city, postal_code')
    .eq('organization_id', org.id)
    .maybeSingle()
  const p = (data ?? {}) as Record<string, string | null>
  const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null)
  return {
    name: clean(p.trade_name) ?? clean(p.legal_name) ?? org.name,
    taxId: clean(p.tax_id),
    address:
      [p.street, p.street_number, p.district, p.city, p.postal_code]
        .map(clean)
        .filter(Boolean)
        .join(', ') || null,
  }
}
