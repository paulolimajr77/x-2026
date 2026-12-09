import { notFound } from 'next/navigation'
import { HomeView } from '@/components/home/home-view'
import { ClinicScope } from '@/components/tenancy/ClinicScope'
import { getActiveOrg, getMyPermissions } from '@/lib/auth/guards'
import { formatInstant, todayIn } from '@/lib/dates'
import { displayName } from '@/lib/display-name'
import { setupProgress } from '@/lib/home/setup'
import { toSetupFacts, type HomeScope } from '@/lib/home/overview'
import { loadHomeOverview } from '@/lib/home/read'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'
import { loadMyProfileName } from '@/lib/tenancy/shell-data'

// Início (1.22). A página só junta o que o banco já calculou com a permissão de quem pede; o
// "hoje" e a hora da saudação são os da clínica. O alternador Meus/Equipe vai no endereço e o
// banco recusa a equipe para quem só tem "só os meus".
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ escopo?: string | string[] }>
}) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const user = await getSessionUser()
  if (!user) notFound()

  const grants = await getMyPermissions()
  const teamScope = grants.get('agenda.view')?.scope === 'team'
  const requested = (await searchParams).escopo
  const scope: HomeScope = teamScope && requested === 'equipe' ? 'team' : 'mine'

  const db = await createSupabaseServerClient()
  const now = new Date()
  const today = todayIn(org.timezone, now)
  const hour = Number(formatInstant(now, org.locale, org.timezone, 'time').slice(0, 2))
  const [overview, profileName] = await Promise.all([
    loadHomeOverview(db, org.id, scope),
    loadMyProfileName(db, org.id, user.id),
  ])

  const firstName = (profileName ?? displayName(user.user_metadata, user.email))
    .trim()
    .split(/\s+/)[0]
  const facts = overview.setup ? toSetupFacts(overview.setup, org.id, org.country) : null

  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <ClinicScope orgId={org.id}>
        <HomeView
          org={org}
          name={firstName}
          today={today}
          nowIso={now.toISOString()}
          hour={hour}
          scope={scope}
          teamScope={teamScope}
          overview={overview}
          setup={facts ? setupProgress(facts) : null}
        />
      </ClinicScope>
    </main>
  )
}
