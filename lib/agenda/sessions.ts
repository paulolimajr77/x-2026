// Números das sessões de um pacote (tarefa 1.14b). Módulo puro (sem servidor): divide os ids em
// lotes para a função do banco e monta o mapa que a tela usa. A conta em si é do banco
// (public.session_numbers), porque depende de todos os atendimentos da venda.

export type SessionNumber = { number: number; total: number }

/** O banco recusa mais de 1000 ids; cada pedido leva no máximo 500. */
export const SESSION_CHUNK = 500

/** Uma linha de public.session_numbers. */
export type SessionRow = {
  appointment_id: string
  session_number: number
  session_total: number
}

/** Divide a lista em grupos de no máximo `size`, preservando a ordem. */
export function chunk<T>(items: readonly T[], size: number = SESSION_CHUNK): T[][] {
  throw new Error('not_implemented')
}

/** O número da sessão por atendimento; quem não veio na leitura fica fora do mapa. */
export function sessionMap(rows: readonly SessionRow[]): Map<string, SessionNumber> {
  throw new Error('not_implemented')
}
