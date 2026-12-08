import { notFound, redirect } from 'next/navigation'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { ServicesView } from '@/components/settings/services/ServicesView'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import type { ServiceRow, ServiceWithPrices } from '@/lib/services/schema'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { withMemberNames } from '@/lib/team/member-name'

type TierRow = { service_id: string; min_qty: number; unit_price_cents: number }
type PackRow = {
  id: string
  service_id: string
  sessions: number
  total_cents: number
  active: boolean
  sort: number
}
type TermRow = { service_id: string; months: number; monthly_price_cents: number }
type ProfessionalRow = { service_id: string; user_id: string; single_price_cents: number | null }
type PackPriceRow = { pack_id: string; user_id: string; total_cents: number }
type DirectoryRow = {
  user_id: string
  display_name: string | null
  collaborator_type: string
  status: string
}

// Serviços (doc 12 §31, §53, §63). Confere a clínica ativa e clinic_settings.services_view no
// servidor; o banco confere de novo (RLS). Quem só vê, não edita (services_edit).
export default async function ServicesPage() {
  const org = await getActiveOrg()
  if (!org) notFound()
  const grants = await getMyPermissions()

  if (!grants.has('clinic_settings.services_view')) {
    // Quem não vê esta tela mas vê outra de Configurações vai para a primeira dela.
    const first = visibleSettingsGroups(menuCan(grants))[0]?.items[0]
    if (first) redirect(first.href)
    notFound()
  }

  const db = await createSupabaseServerClient()
  const [services, tiers, terms, packs, professionals, packPrices, directory] = await Promise.all([
    db.from('services').select('*').eq('organization_id', org.id).order('name'),
    db
      .from('service_package_tiers')
      .select('service_id, min_qty, unit_price_cents')
      .eq('organization_id', org.id),
    db
      .from('service_plan_terms')
      .select('service_id, months, monthly_price_cents')
      .eq('organization_id', org.id),
    db
      .from('service_packs')
      .select('id, service_id, sessions, total_cents, active, sort')
      .eq('organization_id', org.id),
    db
      .from('service_professionals')
      .select('service_id, user_id, single_price_cents')
      .eq('organization_id', org.id),
    db
      .from('service_pack_prices')
      .select('pack_id, user_id, total_cents')
      .eq('organization_id', org.id),
    db.rpc('org_directory', { p_org: org.id }),
  ])
  const failure =
    services.error ??
    tiers.error ??
    terms.error ??
    packs.error ??
    professionals.error ??
    packPrices.error ??
    directory.error
  if (failure) throw new Error(`Serviços: falha ao ler: ${failure.message}`)

  const list: ServiceWithPrices[] = ((services.data ?? []) as ServiceRow[]).map((s) => ({
    ...s,
    tiers: ((tiers.data ?? []) as TierRow[])
      .filter((x) => x.service_id === s.id)
      .map((x) => ({ minQty: x.min_qty, unitCents: Number(x.unit_price_cents) })),
    terms: ((terms.data ?? []) as TermRow[])
      .filter((x) => x.service_id === s.id)
      .map((x) => ({ months: x.months, monthlyCents: Number(x.monthly_price_cents) })),
    packs: ((packs.data ?? []) as PackRow[])
      .filter((x) => x.service_id === s.id)
      .map((x) => ({
        id: x.id,
        sessions: x.sessions,
        totalCents: Number(x.total_cents),
        active: x.active,
        sort: x.sort,
      })),
    professionals: ((professionals.data ?? []) as ProfessionalRow[])
      .filter((x) => x.service_id === s.id)
      .map((x) => ({
        userId: x.user_id,
        singlePriceCents: x.single_price_cents === null ? null : Number(x.single_price_cents),
      })),
    packPrices: ((packPrices.data ?? []) as PackPriceRow[])
      .filter((x) =>
        ((packs.data ?? []) as PackRow[]).some((p) => p.id === x.pack_id && p.service_id === s.id),
      )
      .map((x) => ({ packId: x.pack_id, userId: x.user_id, totalCents: Number(x.total_cents) })),
  }))
  // Profissionais de saúde ativos: quem pode entrar na lista "Faz este serviço" (1.10d).
  // Colega sem nome (sem "Ver equipe" o banco não manda parte do e-mail): texto de reserva.
  const people = await withMemberNames((directory.data ?? []) as DirectoryRow[])
  const listedIds = new Set(((professionals.data ?? []) as ProfessionalRow[]).map((x) => x.user_id))
  const healthProfessionals = [
    ...people
      .filter((d) => d.status === 'active' && d.collaborator_type === 'health_professional')
      .map((d) => ({ id: d.user_id, name: d.display_name, left: false })),
    // Quem saiu (ou mudou de tipo) mas continua na lista de algum serviço: aparece para ser tirado.
    ...people
      .filter(
        (d) =>
          listedIds.has(d.user_id) &&
          !(d.status === 'active' && d.collaborator_type === 'health_professional'),
      )
      .map((d) => ({ id: d.user_id, name: d.display_name, left: true })),
  ]

  return (
    <ClinicScope orgId={org.id}>
      <ServicesView
        services={list.map((s) => ({
          ...s,
          single_price_cents: s.single_price_cents === null ? null : Number(s.single_price_cents),
        }))}
        canEdit={grants.has('clinic_settings.services_edit')}
        professionals={healthProfessionals}
        country={org.country}
        currency={org.currency}
        locale={org.locale}
      />
    </ClinicScope>
  )
}
