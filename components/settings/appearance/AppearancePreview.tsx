'use client'
import { Sparkles, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { ShellAvatar } from '@/components/layout/ClinicCard'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { rootAppearance, type Appearance } from '@/lib/appearance/schema'

/**
 * Amostra das peças com as escolhas ainda não gravadas. Os atributos ficam neste bloco, então só
 * ele muda. Os botões e o campo são só desenho (inert): não respondem.
 */
export function AppearancePreview({ draft }: { draft: Appearance }) {
  const t = useTranslations('appearance.preview')
  const id = useId()
  const look = rootAppearance(draft)

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="appearance-preview"
      {...look.attributes}
      style={look.variables as React.CSSProperties}
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-background p-5 text-foreground max-tab:p-3.5"
    >
      <h2 id={`${id}-title`} className="text-[1.1em] font-semibold">
        {t('title')}
      </h2>
      <div inert>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <ShellAvatar name={t('name')} />
                <div className="min-w-0">
                  <p className="font-bold">{t('name')}</p>
                  <p className="text-xs text-muted-foreground">{t('details')}</p>
                </div>
              </div>
              <Badge variant="brand">{t('status')}</Badge>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-notes`}>{t('notes')}</Label>
              <Input id={`${id}-notes`} readOnly value={t('notesValue')} />
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button type="button">{t('receive')}</Button>
              <Button type="button" variant="outline">
                {t('edit')}
              </Button>
              <Button type="button" variant="ai">
                <Sparkles aria-hidden="true" />
                {t('summary')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
      <Alert variant="warn" role="note">
        <TriangleAlert aria-hidden="true" />
        <span>{t('overdue')}</span>
      </Alert>
      <Alert variant="ai" role="note">
        <Sparkles aria-hidden="true" />
        <span>{t('ai')}</span>
      </Alert>
    </section>
  )
}
