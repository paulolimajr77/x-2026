import { Orbit } from './Orbit'

/**
 * Cabeçalho de página: caminho, título com o arco, subtítulo e ações à direita. No celular o
 * botão principal ocupa a linha.
 */
export function PageHeader({
  title,
  breadcrumb,
  subtitle,
  actions,
}: {
  title: string
  breadcrumb?: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-[18px] max-tab:items-stretch">
      <div className="min-w-0 max-tab:w-full">
        {breadcrumb ? (
          <p className="text-xs break-words text-muted-foreground">{breadcrumb}</p>
        ) : null}
        <h1 className="text-[1.75em] leading-tight font-bold break-words text-ink">{title}</h1>
        <Orbit />
        {subtitle ? <p className="mt-1 break-words text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2.5 max-desk:*:min-h-11 max-tab:w-full max-tab:[&>.bg-brand]:flex-1 max-tab:[&>[data-variant=default]]:flex-1">
          {actions}
        </div>
      ) : null}
    </header>
  )
}
