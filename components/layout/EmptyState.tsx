import { InboxIcon } from 'lucide-react'
import { Orbit } from './Orbit'

/** Estado vazio: ícone, o que falta, por quê, e a ação que resolve. */
export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string
  description?: string
  action?: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card px-5 py-[34px] text-center"
      data-testid="empty-state"
    >
      <span
        aria-hidden="true"
        className="flex size-14 items-center justify-center rounded-lg bg-primary-soft text-primary-ink [&>svg]:size-6"
      >
        {icon ?? <InboxIcon />}
      </span>
      <h2 className="text-[1.1em] font-semibold break-words text-ink">{title}</h2>
      <Orbit className="mt-0" />
      {description ? <p className="max-w-[340px] text-muted-foreground">{description}</p> : null}
      {action ? <div className="flex flex-wrap justify-center gap-2.5">{action}</div> : null}
    </div>
  )
}
