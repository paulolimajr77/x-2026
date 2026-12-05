import { notFound } from 'next/navigation'
import { Receipt } from '@/components/finance/receipt'
import { getActiveOrg } from '@/lib/auth/guards'
import { getReceipt } from '@/lib/finance/actions'

// Financeiro › Recibo de uma receita paga. A clínica ativa e a permissão são conferidas no
// servidor e de novo no banco (finance_receipt, que também registra a emissão). Quem não pode
// ver, o id que não existe, o lançamento pendente e o de outra clínica têm o MESMO aviso de
// "não encontrado": nunca dado, nunca pista de qual dos casos é.
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const org = await getActiveOrg()
  if (!org) notFound()
  const { id } = await params
  const result = await getReceipt(org.id, id)
  if (!result.ok) {
    // Falha de verdade (banco fora do ar, forma inesperada) não vira "não encontrado".
    if (result.error === 'generic') throw new Error('Financeiro: falha ao gerar o recibo')
    notFound()
  }
  return (
    <main className="min-w-0 flex-1 px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4 print:p-0">
      <Receipt receipt={result.receipt} money={{ currency: org.currency, locale: org.locale }} />
    </main>
  )
}
