'use client'
import { Sun } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import { setThemePreference } from '@/lib/appearance/actions'
import type { Theme } from '@/lib/appearance/color'

function Toggle({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return (
    <Button
      type="submit"
      variant="ghost"
      size="icon"
      data-testid="theme-toggle"
      aria-label={label}
      title={label}
      aria-busy={pending}
    >
      <Sun aria-hidden="true" />
    </Button>
  )
}

/**
 * Alterna o tema para quem está usando este navegador (cookie). Não muda a aparência gravada da
 * clínica.
 */
export function ThemeToggle({ theme }: { theme: Theme }) {
  const t = useTranslations('shell')
  const next: Theme = theme === 'dark' ? 'light' : 'dark'
  return (
    <form action={setThemePreference} className="flex-none">
      <input type="hidden" name="theme" value={next} />
      <Toggle label={t(next === 'dark' ? 'useDarkTheme' : 'useLightTheme')} />
    </form>
  )
}
