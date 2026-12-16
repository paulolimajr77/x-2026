/**
 * OS DOIS SINAIS COM QUE O WHATSAPP RESTRINGE UM NÚMERO A CONTATOS NOVOS (porte de
 * lib/waha/restricao-do-numero.ts do Deskcomm). Chegam com a sessão `WORKING`: não são queda.
 *
 *   - `reachoutTimelock` (463): o WhatsApp sombreou o número por excesso de contatos novos.
 *   - `messageCapping` (475, `cappingStatus: "CAPPED"`): a cota de contatos novos do ciclo acabou.
 *
 * `null` NÃO é "está tudo bem": o campo fica ausente até o WhatsApp aplicar a restrição. Quem não
 * mediu (`semMedida`) não pode limpar a marca que outro caminho pôs.
 */
export type RestricaoDoNumero = {
  codigo: '463' | '475' | null
  semMedida: boolean
}

function objeto(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null
}

/** Lê `{ reachoutTimelock, messageCapping }` do `me` da sessão. */
export function lerRestricaoDoNumero(entrada: unknown): RestricaoDoNumero {
  const bruto = objeto(entrada)
  const timelock = objeto(bruto?.reachoutTimelock)
  const capping = objeto(bruto?.messageCapping)

  const timelockMedido = typeof timelock?.isActive === 'boolean'
  const cappingMedido = typeof capping?.cappingStatus === 'string'

  // O timelock vem primeiro: é bloqueio, não cota.
  if (timelockMedido && timelock?.isActive === true) return { codigo: '463', semMedida: false }
  if (cappingMedido && String(capping?.cappingStatus).toUpperCase() === 'CAPPED') {
    return { codigo: '475', semMedida: false }
  }
  return { codigo: null, semMedida: !timelockMedido && !cappingMedido }
}
