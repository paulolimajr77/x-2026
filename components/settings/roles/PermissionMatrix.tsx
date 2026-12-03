'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { useViewport } from '@/hooks/use-viewport'
import {
  PERMISSION_AREAS,
  type PermissionArea,
  type PermissionKey,
} from '@/lib/permissions/catalog'
import { areaSummary, grantedAreas, keysOfArea, type GrantState } from '@/lib/permissions/matrix'
import { PermissionRow } from './PermissionRow'

// Ordem das duas colunas do desenho; numa coluna só, a ordem do catálogo.
const LEFT: readonly PermissionArea[] = [
  'agenda',
  'patients',
  'system',
  'automations',
  'ai_channels',
  'files',
]
const COLUMNS = [LEFT, PERMISSION_AREAS.filter((area) => !LEFT.includes(area))]

/** As 12 áreas em sanfonas, cada uma com quantas permissões estão ligadas. */
export function PermissionMatrix({
  state,
  mine,
  readOnly,
  onChange,
}: {
  state: GrantState
  mine: ReadonlyMap<PermissionKey, unknown>
  readOnly: boolean
  onChange: (next: GrantState) => void
}) {
  const t = useTranslations('roles')
  const ta = useTranslations('permissionAreas')
  const [open, setOpen] = useState<string[]>(['agenda'])
  const columns = useViewport() === 'desktop' ? COLUMNS : [PERMISSION_AREAS]

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[1.1em] font-semibold">{t('matrixTitle')}</h2>
        <p className="text-xs text-muted-foreground" data-testid="role-areas-count">
          {t('areasWithAccess', { granted: grantedAreas(state), total: PERMISSION_AREAS.length })}
        </p>
      </div>
      <Accordion
        type="multiple"
        value={open}
        onValueChange={setOpen}
        className="grid items-start gap-4 desk:grid-cols-2"
      >
        {columns.map((areas, index) => (
          <div key={index} className="flex min-w-0 flex-col gap-3">
            {areas.map((area) => {
              const { granted, total } = areaSummary(state, area)
              return (
                <AccordionItem key={area} value={area} data-testid={`role-area-${area}`}>
                  <AccordionTrigger>
                    <span className="min-w-0 flex-1 break-words">{ta(area)}</span>
                    <Badge variant={granted ? 'brand' : 'neutral'} data-testid="area-badge">
                      {granted ? t('areaCount', { granted, total }) : t('noAccess')}
                    </Badge>
                  </AccordionTrigger>
                  <AccordionContent>
                    {keysOfArea(area).map((key) => (
                      <PermissionRow
                        key={key}
                        permission={key}
                        state={state}
                        mine={mine}
                        readOnly={readOnly}
                        onChange={onChange}
                      />
                    ))}
                  </AccordionContent>
                </AccordionItem>
              )
            })}
          </div>
        ))}
      </Accordion>
    </section>
  )
}
