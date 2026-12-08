// Folha de impressão da ficha e da venda (tarefa 1.29): cabeçalho com os dados da clínica, o
// título e a tabela. Na impressão, a casca do app e o botão somem (print:hidden), como no recibo.
import { PrintButton } from './print-button'

export type PrintClinic = { name: string; taxId: string | null; address: string | null }

export function PrintLayout({
  clinic,
  title,
  subtitle,
  printLabel,
  printedAt,
  children,
}: {
  clinic: PrintClinic
  title: string
  subtitle: string | null
  printLabel: string
  printedAt: string
  children: React.ReactNode
}) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 print:max-w-none">
      <div className="flex justify-end print:hidden">
        <PrintButton label={printLabel} />
      </div>
      <article
        className="flex flex-col gap-6 rounded-xl border bg-card p-8 break-words text-ink max-tab:p-5 print:border-0 print:p-0 print:shadow-none"
        data-testid="print-sheet"
      >
        <header className="flex flex-col gap-1 border-b pb-4">
          <p className="text-base font-bold">{clinic.name}</p>
          {clinic.taxId ? <p className="text-xs text-muted-foreground">{clinic.taxId}</p> : null}
          {clinic.address ? (
            <p className="text-xs text-muted-foreground">{clinic.address}</p>
          ) : null}
          <h1 className="mt-3 text-xl font-bold">{title}</h1>
          {subtitle ? <p className="text-sm">{subtitle}</p> : null}
          <p className="text-xs text-muted-foreground">{printedAt}</p>
        </header>
        {children}
      </article>
    </div>
  )
}

/** Tabela simples, legível no papel e no celular (rola dentro do quadro, não a página). */
export function PrintTable({ heads, rows }: { heads: string[]; rows: string[][] }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} className="border-b py-1.5 pr-3 text-left font-semibold">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="py-1.5 pr-3 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
