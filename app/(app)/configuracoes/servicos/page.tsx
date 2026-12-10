import { notFound, redirect } from 'next/navigation'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { ServicesView } from '@/components/settings/services/ServicesView'
import { menuCan } from '@/lib/import/access'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import type { ServiceRow, ServiceWithPrices } from '@/lib/services/schema'
import { visibleSettingsGroups } from '@/lib/settings-nav'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { withMemberNames } from '@/lib/team/member-name'

type ProfessionalRow = { service_id: string; user_id: string }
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
  // As colunas de preço não são legíveis pela sessão (1.43): os preços vêm de service_price_list,
  // que só devolve linhas a quem vê valores ou edita serviços. Sem elas, os campos de preço ficam vazios.
  const [services, packs, professionals, directory, prices] = await Promise.all([
    db
      .from('services')
      .select(
        'id, name, duration_min, description, is_group_class, sells_single, sells_package, sells_plan, package_discount_enabled, plan_sessions_per_week, vat_mode, vat_rate_bp, vat_exemption_reason, status, updated_at',
      )
      .eq('organization_id', org.id)
      .order('name'),
    db
      .from('service_packs')
      .select('id, service_id, sessions, active, sort')
      .eq('organization_id', org.id),
    db.from('service_professionals').select('service_id, user_id').eq('organization_id', org.id),
    db.rpc('org_directory', { p_org: org.id }),
    db.rpc('service_price_list', { p_org: org.id }),
  ])
  const failure =
    services.error ?? packs.error ?? professionals.error ?? directory.error ?? prices.error
  if (failure) throw new Error(`Serviços: falha ao ler: ${failure.message}`)

  const priceRows = prices.data ?? []
  const cents = (kind: string, serviceId: string) =>
    priceRows.find((x) => x.kind === kind && x.service_id === serviceId)?.cents ?? null
  const list: ServiceWithPrices[] = (
    (services.data ?? []) as Omit<ServiceRow, 'single_price_cents'>[]
  ).map((s) => ({
    ...s,
    single_price_cents: cents('single', s.id),
    tiers: priceRows
      .filter((x) => x.kind === 'tier' && x.service_id === s.id)
      .map((x) => ({ minQty: x.min_qty ?? 0, unitCents: Number(x.cents) })),
    terms: priceRows
      .filter((x) => x.kind === 'plan' && x.service_id === s.id)
      .map((x) => ({ months: x.months ?? 0, monthlyCents: Number(x.cents) })),
    // Sem permissão de ver valores não há linha de preço: os packs somem junto (o valor é o pack).
    packs: priceRows
      .filter((x) => x.kind === 'pack' && x.service_id === s.id)
      .flatMap((x) => {
        const pack = (packs.data ?? []).find((p) => p.id === x.pack_id)
        return pack
          ? [
              {
                id: pack.id,
                sessions: pack.sessions,
                totalCents: Number(x.cents),
                active: pack.active,
                sort: pack.sort,
              },
            ]
          : []
      }),
    professionals: ((professionals.data ?? []) as ProfessionalRow[])
      .filter((x) => x.service_id === s.id)
      .map((x) => ({ userId: x.user_id })),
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
