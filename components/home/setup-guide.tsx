'use client'
// Guia "Configure sua clínica" (1.22): recolhível, progresso, os dez passos com destino e o
// "Pular guia". O guia só chega aqui quando a pessoa tem clinic_settings.profile_edit.
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { skipImportStep, skipSetupGuide } from '@/lib/home/actions'
import type { SetupStep } from '@/lib/home/setup'

export function SetupGuide({
  orgId,
  steps,
  done,
}: {
  orgId: string
  steps: SetupStep[]
  done: number
}) {
  const t = useTranslations('home.guide')
  const tErr = useTranslations('home.errors')
  const [open, setOpen] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const run = (action: (org: string) => Promise<{ ok: boolean; error: string | null }>) => {
    setError(null)
    startTransition(async () => {
      const result = await action(orgId)
      if (!result.ok && result.error) setError(result.error)
    })
  }

  return (
    <Card className="gap-0 py-0 max-tab:py-0" data-testid="setup-guide">
      <div className="flex items-center justify-between gap-3 px-5 py-[18px] max-tab:px-3.5">
        <h2 className="text-[1.1em] font-semibold text-ink">{t('title')}</h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
          {open ? t('collapse') : t('expand')}
        </Button>
      </div>

      {open ? (
        <CardContent className="pb-[18px] max-tab:px-3.5">
          <div className="flex items-center gap-3">
            <Progress
              value={done}
              max={steps.length}
              aria-label={t('progress', { done, total: steps.length })}
              className="flex-1"
            />
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              {t('progress', { done, total: steps.length })}
            </span>
          </div>

          <ul className="mt-3.5 grid gap-2 tab:grid-cols-2 desk:grid-cols-3">
            {steps.map((step, index) => {
              const label = t(`steps.${step.key}`)
              const state = step.done ? t('review') : t('todo')
              return (
                <li
                  key={step.key}
                  className={
                    step.done
                      ? 'flex min-h-11 items-center rounded-lg border bg-muted/50'
                      : 'flex min-h-11 items-center rounded-lg border bg-card'
                  }
                  data-testid={`setup-step-${step.key}`}
                  data-done={step.done}
                >
                  <Link
                    href={step.href}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
                  >
                    <span
                      aria-hidden="true"
                      className={
                        step.done
                          ? 'flex size-6 flex-none items-center justify-center rounded-full bg-ok-soft text-ok'
                          : 'flex size-6 flex-none items-center justify-center rounded-full border text-xs font-bold text-muted-foreground'
                      }
                    >
                      {step.done ? <CheckIcon className="size-3.5" /> : index + 1}
                    </span>
                    <span
                      className={
                        step.done
                          ? 'min-w-0 flex-1 truncate text-sm text-muted-foreground'
                          : 'min-w-0 flex-1 truncate text-sm font-semibold text-ink'
                      }
                    >
                      {label}
                    </span>
                    <span className="flex-none text-xs text-muted-foreground">{state}</span>
                  </Link>
                  {step.key === 'import' && !step.done ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mr-1"
                      disabled={pending}
                      onClick={() => run(skipImportStep)}
                    >
                      {t('skipImport')}
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>

          {error ? (
            <p role="alert" className="mt-2 text-xs text-danger">
              {error === 'forbidden'
                ? tErr('forbidden')
                : error === 'clinicChanged'
                  ? tErr('clinicChanged')
                  : tErr('generic')}
            </p>
          ) : null}

          <div className="mt-2 flex justify-end">
            <Button
              type="button"
              variant="link"
              size="sm"
              disabled={pending}
              onClick={() => run(skipSetupGuide)}
            >
              {t('skipGuide')}
            </Button>
          </div>
        </CardContent>
      ) : null}
    </Card>
  )
}
