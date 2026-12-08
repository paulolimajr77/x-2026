// Venda paga por atendimento (1.33): o total do pack dividido pelas sessões, para baixo, e a última
// sessão leva os centavos que sobram (500,00 em 6 = 5 x 83,33 + 83,35). A mesma regra do banco
// (app.sale_session_amount); a tela mostra o resultado no resumo.

export function sessionCharges(totalCents: number, qty: number): number[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new RangeError(`O total tem de ser um inteiro de centavos (recebido: ${totalCents})`)
  }
  if (!Number.isInteger(qty) || qty < 1) {
    throw new RangeError(`A quantidade tem de ser um inteiro maior que zero (recebido: ${qty})`)
  }
  const base = Math.floor(totalCents / qty)
  return Array.from({ length: qty }, (_, i) => (i < qty - 1 ? base : totalCents - base * (qty - 1)))
}
