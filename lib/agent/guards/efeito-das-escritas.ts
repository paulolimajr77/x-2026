// Efeito das escritas do turno (porte reduzido do Deskcomm lib/ai/runtime/efeito-das-escritas.ts):
// "já registrei" só sai se uma escrita teve efeito NESTE turno. No Clinic-AI o predicado lê o que o
// turno já guarda (`TurnState.toolCalls`); os recibos de agenda chegam com a 2.11b.
export type LeituraDoEfeito = 'produziu_efeito' | 'falhou' | 'nao_tentada'

export interface EfeitoDasEscritas {
  desfechoDe(ferramenta: string): LeituraDoEfeito
  produziuEfeito(ferramenta: string): boolean
}

export function efeitoDasChamadas(
  chamadas: readonly { name: string; ok: boolean }[],
): EfeitoDasEscritas {
  const desfechoDe = (ferramenta: string): LeituraDoEfeito => {
    const feitas = chamadas.filter((c) => c.name === ferramenta)
    if (feitas.length === 0) return 'nao_tentada'
    return feitas.some((c) => c.ok) ? 'produziu_efeito' : 'falhou'
  }
  return { desfechoDe, produziuEfeito: (f) => desfechoDe(f) === 'produziu_efeito' }
}
