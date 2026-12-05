import { Lock } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { PERMISSION_AREAS } from '@/lib/permissions/catalog'
import type { RoleSummary } from '@/lib/roles/schema'

/** Um cartão por perfil: nome, cadeado se protegido, quantas pessoas e quantas áreas. */
export function RoleCards({ roles }: { roles: RoleSummary[] }) {
  const t = useTranslations('roles')
  return (
    <ul
      aria-label={t('listLabel')}
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-4"
    >
      {roles.map((role) => (
        <li key={role.role_id} className="min-w-0">
          <Link
            href={`/configuracoes/perfis/${role.role_id}`}
            data-testid="role-card"
            className="block h-full rounded-xl focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <Card className="h-full transition-colors hover:border-brand">
              <CardContent className="flex h-full flex-col items-start gap-2">
                <h2 className="max-w-full text-[1.1em] font-semibold break-words text-ink">
                  {role.name}
                </h2>
                {role.is_protected ? (
                  <Badge variant="neutral" data-testid="role-card-protected">
                    <Lock aria-hidden="true" />
                    {t('protected')}
                  </Badge>
                ) : null}
                <Badge variant="neutral" data-testid="role-card-audience">
                  {t(`audience.${role.audience}`)}
                </Badge>
                <p className="max-w-full break-words text-muted-foreground">
                  {role.description ?? t('noDescription')}
                </p>
                <div className="mt-auto flex w-full flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-muted-foreground" data-testid="role-card-members">
                    {t('members', { count: role.members })}
                  </span>
                  <Badge
                    variant={role.areas_granted ? 'brand' : 'neutral'}
                    data-testid="role-card-areas"
                  >
                    {t('areas', { granted: role.areas_granted, total: PERMISSION_AREAS.length })}
                  </Badge>
                </div>
              </CardContent>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  )
}
