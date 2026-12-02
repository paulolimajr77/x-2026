import { cn } from '@/lib/utils'

/** Arco da órbita (tirado do ícone), desenhado sob os títulos. Só enfeite. */
export function Orbit({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 9"
      fill="none"
      className={cn('mt-1.5 block h-[9px] w-16 flex-none', className)}
    >
      <path d="M2 2C16 9 44 9 62 2" stroke="var(--p)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}
