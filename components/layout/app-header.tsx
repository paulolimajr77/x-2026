import { getTranslations } from 'next-intl/server'
import { logout } from '@/lib/auth/actions'
import type { ActiveOrg } from '@/lib/tenancy/active-org'
import { switchClinic } from '@/lib/tenancy/actions'

// Cabeçalho mínimo da área logada (a tarefa 0.9 leva isto para a barra lateral):
// nome da clínica ativa, seletor de clínica (2+ clínicas) e botão de sair.
export async function AppHeader({ org, orgs }: { org: ActiveOrg; orgs: ActiveOrg[] }) {
  const t = await getTranslations('header')

  return (
    <header className="border-b">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-col">
          <span className="text-xs text-muted-foreground">{t('activeClinic')}</span>
          <span className="font-medium" data-testid="active-clinic-name">
            {org.name}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {orgs.length > 1 ? (
            <form action={switchClinic} className="flex items-center gap-2">
              <label htmlFor="clinic-switcher" className="text-sm">
                {t('switchClinic')}
              </label>
              <select
                id="clinic-switcher"
                name="orgId"
                defaultValue={org.id}
                className="rounded-md border bg-background px-2 py-1 text-sm"
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="rounded-md border px-3 py-1 text-sm">
                {t('switchSubmit')}
              </button>
            </form>
          ) : null}
          <form action={logout}>
            <button type="submit" className="rounded-md border px-3 py-1 text-sm">
              {t('logout')}
            </button>
          </form>
        </div>
      </div>
    </header>
  )
}
